from __future__ import annotations

import sys
import builtins
import tempfile
import unittest
from unittest.mock import Mock, patch
from pathlib import Path
from typing import Any, Dict


TEST_DIR = Path(__file__).resolve().parent
RUNTIME_DIR = TEST_DIR.parent
ANALYSIS_DIR = RUNTIME_DIR.parent
BACKEND_SRC_DIR = ANALYSIS_DIR.parents[1]

sys.path.insert(0, str(RUNTIME_DIR))
sys.path.insert(0, str(BACKEND_SRC_DIR / "skill-shared" / "python"))

from registry import AnalysisEngineRegistry  # noqa: E402
from api import AnalysisRequest, _exception_error_code  # noqa: E402
from contracts import AnalysisCapabilityError  # noqa: E402
from structure_protocol.structure_model_v2 import StructureModelV2  # noqa: E402


def _coordinate_system(dimension: str = "2d") -> dict:
    return {
        "semantics": "global-z-up",
        "version": 1,
        "dimension": dimension,
        "plane": "xz" if dimension == "2d" else None,
        "dof_order": ["ux", "uy", "uz", "rx", "ry", "rz"],
    }


def build_frame_model() -> StructureModelV2:
    return StructureModelV2.model_validate({
        "schema_version": "2.0.0",
        "unit_system": "SI",
        "coordinate_system": _coordinate_system(),
        "nodes": [
            {"id": "B1", "x": 0.0, "y": 0.0, "z": 0.0, "restraints": [True, True, True, True, True, True]},
            {"id": "B2", "x": 6.0, "y": 0.0, "z": 0.0, "restraints": [True, True, True, True, True, True]},
            {"id": "T1", "x": 0.0, "y": 0.0, "z": 3.6},
            {"id": "T2", "x": 6.0, "y": 0.0, "z": 3.6},
        ],
        "materials": [{"id": "m1", "name": "C30", "E": 30000.0, "nu": 0.2, "rho": 2500.0}],
        "sections": [
            {"id": "s1", "name": "500x500", "type": "rectangular", "properties": {"A": 0.25, "Iy": 0.005, "Iz": 0.005, "J": 0.01}}
        ],
        "elements": [
            {"id": "C1", "type": "column", "nodes": ["B1", "T1"], "material": "m1", "section": "s1"},
            {"id": "C2", "type": "column", "nodes": ["B2", "T2"], "material": "m1", "section": "s1"},
            {"id": "B1", "type": "beam", "nodes": ["T1", "T2"], "material": "m1", "section": "s1"},
        ],
    })


class CapturingRegistry(AnalysisEngineRegistry):
    def __init__(self) -> None:
        super().__init__("test-runtime", "0.1.0")
        self.captured: Dict[str, Any] | None = None

    def list_engines(self) -> list[Dict[str, Any]]:
        return [{
            "id": "builtin-opensees",
            "name": "OpenSees Builtin",
            "version": "0.1.0",
            "kind": "python",
            "adapterKey": "builtin-opensees",
            "capabilities": ["analyze", "validate", "code-check"],
            "supportedAnalysisTypes": ["static", "dynamic", "seismic", "nonlinear"],
            "supportedModelFamilies": ["frame", "truss", "generic"],
            "priority": 100,
            "routingHints": ["high-fidelity", "default"],
            "visibility": "builtin",
            "enabled": True,
            "available": True,
            "status": "available",
            "constraints": {},
            "skillIds": ["opensees-seismic"],
        }]

    def _run_python_analysis(
        self,
        adapter_key: str,
        analysis_type: str,
        model: StructureModelV2,
        parameters: Dict[str, Any],
    ) -> Dict[str, Any]:
        skill = self._resolve_builtin_skill(adapter_key, analysis_type)
        self.captured = {
            "adapterKey": adapter_key,
            "analysisType": analysis_type,
            "parameters": parameters,
            "skillId": skill["id"] if skill else None,
        }
        return {
            "workflowInputMode": "structured_seismic_workflow",
            "data": {"workflowInputMode": "structured_seismic_workflow"},
            "meta": {"analysisSkillId": self.captured["skillId"]},
        }


class AnalysisRegistryTest(unittest.TestCase):
    def test_pkpm_availability_prepares_the_installed_sdk_before_import(self):
        registry = AnalysisEngineRegistry("test-runtime", "0.1.0")
        imported = []
        prepared = []
        original_import = builtins.__import__

        def import_with_order_check(name, *args, **kwargs):
            if name == "APIPyInterface":
                self.assertTrue(prepared, "The pip binding must not be imported before SDK preparation")
                imported.append(name)
                return object()
            return original_import(name, *args, **kwargs)

        with tempfile.TemporaryDirectory() as folder:
            cycle = Path(folder) / "JWSCYCLE.exe"
            cycle.touch()
            with patch.dict("os.environ", {"PKPM_CYCLE_PATH": str(cycle)}), \
                    patch("registry.load_skill_symbol", return_value=lambda path: prepared.append(path)) as load, \
                    patch("builtins.__import__", side_effect=import_with_order_check):
                self.assertIsNone(registry._pkpm_unavailable_reason())
            load.assert_called_once_with("analysis/pkpm-static/native_installation.py", "prepare_sdk")
            self.assertEqual(prepared, [cycle])
            self.assertEqual(imported, ["APIPyInterface"])

    def test_pkpm_sdk_preparation_failure_does_not_fall_back_to_another_binding(self):
        registry = AnalysisEngineRegistry("test-runtime", "0.1.0")
        prepare = Mock(side_effect=ImportError("SDK unavailable"))
        with tempfile.TemporaryDirectory() as folder:
            cycle = Path(folder) / "JWSCYCLE.exe"
            cycle.touch()
            with patch.dict("os.environ", {"PKPM_CYCLE_PATH": str(cycle)}), \
                    patch.dict("sys.modules", {"APIPyInterface": Mock()}), \
                    patch("registry.load_skill_symbol", return_value=prepare):
                self.assertEqual(registry._pkpm_unavailable_reason(), "APIPyInterface Python extension not found")
            prepare.assert_called_once_with(cycle)

    def test_unmapped_extension_controls_fail_before_any_builtin_solver_executes(self):
        for engine in ("builtin-opensees", "builtin-pkpm", "builtin-yjk"):
            registry = CapturingRegistry()
            manifest = {**registry.list_engines()[0], "id": engine, "adapterKey": engine}
            for extra in ({"beam_theory": "Timoshenko", "shear_deformation": True},
                          {"unmapped_switch": False}, {"unmapped_value": 0}, {"note": "annotation"}):
                with self.subTest(engine=engine, extra=extra):
                    raw = build_frame_model().model_dump(mode="json", exclude_unset=True)
                    raw["analysis_control"] = {"extra": extra}
                    model = StructureModelV2.model_validate(raw)
                    before = model.model_dump(mode="json")
                    with patch.object(registry, "list_engines", return_value=[manifest]), \
                            patch.object(registry, "_execute_analysis_selection") as execute:
                        with self.assertRaises(AnalysisCapabilityError) as caught:
                            registry.run_analysis("static", model, {}, engine)
                    self.assertEqual(caught.exception.error_code, "ENGINE_INPUT_UNSUPPORTED")
                    self.assertEqual(caught.exception.meta["engineId"], engine)
                    self.assertIsNone(caught.exception.meta["fallbackFrom"])
                    self.assertEqual(caught.exception.detail["inputFields"],
                                     [f'analysis_control.extra["{key}"]' for key in sorted(extra)])
                    execute.assert_not_called()
                    self.assertEqual(model.model_dump(mode="json"), before)

    def test_empty_extension_controls_keep_the_existing_execution_path(self):
        registry = CapturingRegistry()
        raw = build_frame_model().model_dump(mode="json", exclude_unset=True)
        raw["analysis_control"] = {"extra": {}}
        model = StructureModelV2.model_validate(raw)
        with patch.object(registry, "_execute_analysis_selection", return_value={"success": True}) as execute:
            result = registry.run_analysis("static", model, {}, "builtin-opensees")
        execute.assert_called_once()
        self.assertTrue(result["success"])

    def test_remote_engines_receive_their_own_extension_contract_unchanged(self):
        registry = CapturingRegistry()
        manifest = {**registry.list_engines()[0], "id": "remote", "kind": "http", "adapterKey": "remote"}
        raw = build_frame_model().model_dump(mode="json", exclude_unset=True)
        raw["analysis_control"] = {"extra": {"remote_defined_control": 7}}
        model = StructureModelV2.model_validate(raw)
        with patch.object(registry, "list_engines", return_value=[manifest]), \
                patch.object(registry, "_execute_analysis_selection", return_value={"success": True}) as execute:
            result = registry.run_analysis("static", model, {}, "remote")
        self.assertTrue(result["success"])
        self.assertEqual(execute.call_args.args[2].analysis_control.extra, {"remote_defined_control": 7})

    def test_an_explicitly_unexecuted_receipt_cannot_be_published_as_success(self):
        registry = CapturingRegistry()
        for nested in (False, True):
            audit = {"status": "partial", "execution": {"executed": False, "reason": "solver not implemented"},
                     "detailed": {"missingCapabilities": ["full-member-nonlinear"], "nonlinearModelAudit": {"status": "complete"}}}
            receipt = {"success": True, "data": audit} if nested else audit
            with patch.object(registry, "_run_python_analysis", return_value=receipt) as execute:
                with self.assertRaises(AnalysisCapabilityError) as caught:
                    registry.run_analysis("nonlinear", build_frame_model(), {}, "builtin-opensees")
            self.assertEqual(caught.exception.error_code, "ENGINE_INPUT_UNSUPPORTED")
            self.assertEqual(caught.exception.meta["fallbackFrom"], None)
            self.assertEqual(caught.exception.detail["nonlinearModelAudit"]["status"], "complete")
            execute.assert_called_once()

    def test_capability_error_has_a_stable_machine_readable_code(self) -> None:
        error = AnalysisCapabilityError(
            engine="yjk",
            capability="canonical-3d-building-model",
            reason="YJK requires a genuine 3-D model",
        )

        self.assertEqual(_exception_error_code(error), "ENGINE_INPUT_UNSUPPORTED")
        self.assertEqual(error.meta["failureKind"], "capability-boundary")
        self.assertEqual(error.meta["capability"], "canonical-3d-building-model")
        self.assertEqual(_exception_error_code(RuntimeError("solver crashed")), "ANALYSIS_EXECUTION_FAILED")

    def test_worker_request_migrates_v1_before_requiring_the_v2_coordinate_contract(self) -> None:
        legacy_model = build_frame_model().model_dump(mode="json")
        legacy_model["schema_version"] = "1.0.0"
        legacy_model.pop("coordinate_system")
        legacy_model["metadata"] = {}

        request = AnalysisRequest.model_validate({
            "type": "static",
            "model": legacy_model,
            "parameters": {},
        })

        self.assertEqual(request.model.coordinate_system.dimension, "2d")
        self.assertEqual(request.model.coordinate_system.plane, "xz")

    def test_worker_request_rejects_untyped_v2_instead_of_guessing(self) -> None:
        untyped_model = build_frame_model().model_dump(mode="json")
        untyped_model.pop("coordinate_system")

        with self.assertRaisesRegex(ValueError, "typed coordinate_system"):
            AnalysisRequest.model_validate({
                "type": "static",
                "model": untyped_model,
                "parameters": {},
            })

    def test_auto_seismic_analysis_routes_to_opensees_seismic_without_stripping_workflow(self) -> None:
        workflow = {
            "methodPreference": "response_spectrum",
            "designBasis": {
                "siteSeismic": {
                    "intensity": 8,
                    "designGroup": "2",
                    "siteCategory": "III",
                },
            },
        }
        parameters = {"seismicWorkflow": workflow}
        registry = CapturingRegistry()

        result = registry.run_analysis("seismic", build_frame_model(), parameters)

        self.assertIsNotNone(registry.captured)
        self.assertEqual(registry.captured["adapterKey"], "builtin-opensees")
        self.assertEqual(registry.captured["analysisType"], "seismic")
        self.assertEqual(registry.captured["skillId"], "opensees-seismic")
        self.assertEqual(registry.captured["parameters"]["seismicWorkflow"], workflow)
        self.assertEqual(result["meta"]["engineId"], "builtin-opensees")
        self.assertEqual(result["meta"]["selectionMode"], "auto")
        self.assertEqual(result["meta"]["analysisSkillId"], "opensees-seismic")


if __name__ == "__main__":
    unittest.main()
