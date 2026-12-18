from __future__ import annotations

from typing import Any, Dict
from opensees_shared.errors import OpenSeesInputError, OpenSeesCapabilityError

from opensees_dynamic_analysis import OpenSeesDynamicExecutor
from opensees_shared.tags import OpenSeesTagMapper
from structure_protocol.structure_model_v2 import StructureModelV2


def run_analysis(model: StructureModelV2, parameters: Dict[str, Any]) -> Dict[str, Any]:
    analysis_type = parameters.get("analysisType", "modal")
    helper = OpenSeesTagMapper(model)
    executor = OpenSeesDynamicExecutor(helper, parameters)

    try:
        import openseespy.opensees as ops
    except Exception as error:
        from contracts import EngineNotAvailableError
        raise EngineNotAvailableError("builtin-opensees", f"OpenSeesPy is not available: {error}") from error

    if analysis_type != 'time_history' and 'nodalForces' in parameters:
        raise OpenSeesInputError('nodalForces requires transient analysis / 节点力时程仅用于瞬态分析')

    if analysis_type == "modal":
        num_modes = parameters.get("numModes", 10)
        try:
            return executor.modal_analysis(num_modes, ops, parameters.get("direction", "x"))
        except OpenSeesInputError:
            raise
        except Exception as error:
            raise RuntimeError(f"Modal analysis failed: {error}") from error

    if analysis_type == "time_history":
        try:
            return executor.time_history_analysis(
                parameters.get("timeStep", 0.02),
                parameters.get("duration", 20.0),
                parameters.get("dampingRatio", 0.05),
                parameters.get("groundMotion", []),
                ops,
                parameters.get("direction", "x"),
                acceleration_unit=parameters.get("groundMotionUnit", "m/s2"),
                monitor_node_ids=parameters.get("monitorNodeIds"),
                monitor_element_ids=parameters.get("monitorElementIds"),
                monitor_support_node_ids=parameters.get("monitorSupportNodeIds"),
            )
        except OpenSeesInputError:
            raise
        except Exception as error:
            raise RuntimeError(f"Time history analysis failed: {error}") from error

    raise OpenSeesCapabilityError(f"Unknown analysis type: {analysis_type}")
