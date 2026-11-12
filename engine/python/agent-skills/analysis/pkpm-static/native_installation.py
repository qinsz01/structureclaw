"""Resolve the two independently calibrated PKPM layouts by exact binary identity."""
from __future__ import annotations

import hashlib
import os
from pathlib import Path
import sys


PROFILES = (
    {"id": "pkpm-2025-r2.5", "version": "2025R2.5", "material": "ca7a47b9006eb4b4f5f88c37014b0da5c090029de518a1d6ab69dbea0d2f6560",
     "solver": "28adde523fe58491f96727da7250c21e6304e56aef3d0ba0330da9c57e3adaf3", "solverPath": "SAT/SAT64/WINSAT-A_x64.exe"},
    {"id": "pkpm-2027-r1.0.1", "version": "2027R1.0.1", "material": "0045850ca7dfa7f2f3a71fd6b6f807d1be432974f30e388a520185dbf60a00f9",
     "solver": "333b010d067f820c453972833e18bc9db2328059cbba83e456effd0dc79d9a4d", "solverPath": "SAT/WINSAT-A_x64.exe"},
)
_DLL_HANDLES = {}


def prepare_sdk(cycle_path: Path) -> None:
    """Set only this worker's import/DLL paths; keep DLL handles alive."""
    if sys.platform != "win32":
        return
    ribbon = Path(cycle_path).parent.parent / "Ribbon"
    sdk = ribbon / "PythonEnv"
    if sdk.is_dir() and str(sdk) not in sys.path:
        sys.path.insert(0, str(sdk))
    directories = (sdk, ribbon, ribbon / "PM", ribbon / "P-TRANS/x64", ribbon / "SAT",
                   ribbon / "PMSAP64", ribbon.parent / "CFG/X64", ribbon.parent / "CFG")
    existing = [directory for directory in directories if directory.is_dir()]
    path_entries = os.environ.get("PATH", "").split(os.pathsep)
    missing = [str(directory) for directory in existing if str(directory).casefold() not in {entry.casefold() for entry in path_entries}]
    if missing:
        os.environ["PATH"] = os.pathsep.join([*missing, *path_entries])
    for directory in existing:
        key = str(directory)
        if key not in _DLL_HANDLES:
            _DLL_HANDLES[key] = os.add_dll_directory(key)


def material_library(api_path: str | Path):
    sdk = Path(api_path).parent
    candidates = (sdk / "PmsrwData_x64.dll", sdk.parent / "PM/PmsrwData_x64.dll")
    found = [(path, hashlib.sha256(path.read_bytes()).hexdigest()) for path in dict.fromkeys(candidates) if path.is_file()]
    if not found or len({digest for _, digest in found}) != 1:
        raise RuntimeError("Native material DLL is missing or ambiguous / 原生材料库缺失或不唯一")
    path, digest = found[0]
    profile = next((row for row in PROFILES if row["material"] == digest), None)
    if profile is None:
        raise RuntimeError("Native material DLL has not passed this ABI audit / 此原生材料库尚未通过接口验收")
    return path, digest, profile


def numeric_solver(cycle_path: Path):
    ribbon = Path(cycle_path).parent.parent / "Ribbon"
    _, _, profile = material_library(ribbon / "PythonEnv/APIPyInterface.pyd")
    solver = ribbon / profile["solverPath"]
    if not solver.is_file() or hashlib.sha256(solver.read_bytes()).hexdigest() != profile["solver"]:
        raise RuntimeError("Native numeric-section compiler version is not verified / 原生数值截面编译版本尚未验收")
    return solver, profile
