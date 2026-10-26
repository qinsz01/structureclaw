from pathlib import Path
from types import SimpleNamespace
import hashlib
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import native_installation as installation
from native_materials import add_user_material


@pytest.fixture
def binaries(tmp_path, monkeypatch):
    ribbon = tmp_path / "Ribbon"
    cycle = tmp_path / "PkpmCycle/JWSCYCLE.exe"
    cycle.parent.mkdir(); cycle.write_bytes(b"cycle")
    actual_sha = hashlib.sha256
    known = {f"{kind}:{row['id']}".encode(): row[kind] for row in installation.PROFILES for kind in ("material", "solver")}
    monkeypatch.setattr(installation.hashlib, "sha256", lambda value: SimpleNamespace(hexdigest=lambda: known[value])
                        if value in known else actual_sha(value))

    def create(profile, sdk_location="PythonEnv"):
        api = ribbon / sdk_location / "APIPyInterface.pyd"
        api.parent.mkdir(parents=True, exist_ok=True); api.write_bytes(b"api")
        dll = ribbon / ("PM" if profile["id"].startswith("pkpm-2027") else sdk_location) / "PmsrwData_x64.dll"
        dll.parent.mkdir(parents=True, exist_ok=True); dll.write_bytes(("material:" + profile["id"]).encode())
        solver = ribbon / profile["solverPath"]
        solver.parent.mkdir(parents=True, exist_ok=True); solver.write_bytes(("solver:" + profile["id"]).encode())
        return api, dll, solver, cycle
    return create


@pytest.mark.parametrize("profile", installation.PROFILES, ids=lambda row: row["id"])
def test_sdk_and_solver_are_bound_to_the_same_audited_release(binaries, profile):
    api, dll, solver, cycle = binaries(profile)
    assert installation.material_library(api) == (dll, profile["material"], profile)
    assert installation.numeric_solver(cycle) == (solver, profile)


@pytest.mark.parametrize("kind", ("material", "solver"))
def test_changed_binaries_fail_before_any_solver_can_be_launched(binaries, kind):
    api, dll, solver, cycle = binaries(installation.PROFILES[1])
    (dll if kind == "material" else solver).write_bytes(b"unreviewed binary")
    with pytest.raises(RuntimeError, match="ABI audit|not verified"):
        installation.numeric_solver(cycle)
    if kind == "material":
        with pytest.raises(RuntimeError, match="ABI audit"):
            add_user_material(SimpleNamespace(__file__=str(api)), name="test", E=200000., nu=.3, unit_weight=0.)


def test_a_known_solver_from_a_different_release_is_rejected(binaries):
    _, _, solver, cycle = binaries(installation.PROFILES[1])
    solver.write_bytes(("solver:" + installation.PROFILES[0]["id"]).encode())
    with pytest.raises(RuntimeError, match="not verified"):
        installation.numeric_solver(cycle)


def test_conflicting_sdk_and_pm_material_dlls_are_not_selected_by_search_order(binaries):
    api, _, _, _ = binaries(installation.PROFILES[1])
    (api.parent / "PmsrwData_x64.dll").write_bytes(("material:" + installation.PROFILES[0]["id"]).encode())
    with pytest.raises(RuntimeError, match="ambiguous"):
        installation.material_library(api)


def test_missing_material_library_has_a_typed_runtime_failure(tmp_path):
    with pytest.raises(RuntimeError, match="missing or ambiguous"):
        installation.material_library(tmp_path / "APIPyInterface.pyd")


def test_windows_bootstrap_is_process_local_and_keeps_dll_handles_alive(tmp_path, monkeypatch):
    cycle = tmp_path / "PkpmCycle/JWSCYCLE.exe"
    sdk = tmp_path / "Ribbon/PythonEnv"
    pm = tmp_path / "Ribbon/PM"
    sdk.mkdir(parents=True); pm.mkdir()
    monkeypatch.setattr(installation.sys, "platform", "win32")
    monkeypatch.setattr(installation.sys, "path", list(sys.path))
    monkeypatch.setenv("PATH", "original-worker-path")
    handles = {}
    monkeypatch.setattr(installation, "_DLL_HANDLES", handles)
    calls = []
    monkeypatch.setattr(installation.os, "add_dll_directory", lambda directory: calls.append(directory) or object(), raising=False)
    installation.prepare_sdk(cycle)
    assert str(sdk) == sys.path[0]
    assert str(pm) in calls
    assert set(handles) == set(calls)
    assert installation.os.environ["PATH"].endswith("original-worker-path")
    before = list(calls), installation.os.environ["PATH"]
    installation.prepare_sdk(cycle)
    assert (calls, installation.os.environ["PATH"]) == before
