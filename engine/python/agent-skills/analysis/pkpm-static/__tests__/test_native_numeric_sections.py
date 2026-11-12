from __future__ import annotations

import base64
import copy
import hashlib
import json
from pathlib import Path
import struct
import sys
import zlib

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "runtime"))
from native_numeric_sections import (compile_numeric_sections, verify_numeric_sections, has_numeric_sections,
                                    has_explicit_rectangular_sections, _members)
from native_model_contract import pkpm_numeric_section_properties
from contracts import AnalysisCapabilityError


@pytest.fixture
def solved(tmp_path):
    fixture = json.loads((Path(__file__).parent / "fixtures/native-numeric-frame.json").read_text(encoding="utf-8"))
    payloads = {name: zlib.decompress(base64.b64decode(value)) for name, value in fixture["files"].items()}
    for name, raw in payloads.items():
        assert hashlib.sha256(raw).hexdigest() == fixture["sha256"][name]
    (tmp_path / "SDATA.SAT").write_bytes(payloads["SDATA.SAT.precompile"])
    return tmp_path, fixture["model"], payloads


@pytest.mark.parametrize("section_type", ("custom", "general"))
def test_compiler_binds_all_members_and_preserves_the_source_and_unrelated_native_bytes(solved, section_type):
    root, model, payloads = solved
    for section in model["sections"]:
        if section["type"] == "custom":
            section["type"] = section_type
    original = copy.deepcopy(model)
    evidence = compile_numeric_sections(root, model)
    assert len(evidence["members"]) == 42
    assert model == original
    assert evidence["carrier"]["codeDesignGeometry"] is False
    before, after = payloads["SDATA.SAT.precompile"], (root / "SDATA.SAT.compiled").read_bytes()
    changed = {i for i, (a, b) in enumerate(zip(before, after)) if a != b}
    allowed = {i for row in evidence["members"].values() for i in range(row["byteOffset"], row["byteOffset"] + 16)}
    assert changed and changed <= allowed
    assert evidence["members"]["c0-0-1"]["nativeValuesAJIyIz"][2] == pytest.approx(.0037333333333333337 * .6)
    assert evidence["members"]["c0-0-1"]["nativeValuesAJIyIz"][3] == pytest.approx(.01143333333333333 * .6)
    for name in ("SDATA.SAT", "DATA.SAT"):
        (root / name).write_bytes(payloads[name])
    checked = verify_numeric_sections(root, model)
    assert checked["verified"] is True
    assert len(checked["solverDataSha256"]) == 64


def rectangular_source(solved):
    root, model, payloads = solved
    for section in model["sections"]:
        section.update(type="rectangular", shape={"kind": "rectangular", "B": 500., "H": 500.},
                       properties={"A": .25, "J": .008802083333333334,
                                   "Iy": 1 / 192, "Iz": 1 / 192})
    return root, model, payloads


@pytest.mark.parametrize("location", ("properties", "top-level", "both"))
def test_explicit_rectangular_default_shear_areas_are_preserved_and_audited(solved, location):
    root, model, payloads = rectangular_source(solved)
    for section in model["sections"]:
        if location in ("properties", "both"):
            section["properties"].update(Asy=5 * .25 / 6, Asz=5 * .25 / 6)
        if location in ("top-level", "both"):
            section.update(Asy=5 * .25 / 6, Asz=5 * .25 / 6)
    original = copy.deepcopy(model)
    assert has_explicit_rectangular_sections(model)
    evidence = compile_numeric_sections(root, model)
    assert model == original
    for row in evidence["members"].values():
        assert row["properties"]["Asy"] == 5 * .25 / 6
        assert row["properties"]["Asz"] == 5 * .25 / 6
    (root / "DATA.SAT").write_bytes((root / "SDATA.SAT").read_bytes())
    assert verify_numeric_sections(root, model)["verified"] is True


@pytest.mark.parametrize("change", ("area", "missing-A", "bool", "nan", "inf", "duplicate", "box"))
def test_rectangular_shear_declarations_cannot_be_silently_ignored(solved, change):
    root, model, payloads = rectangular_source(solved)
    section = model["sections"][0]
    section["properties"].update(Asy=5 * .25 / 6, Asz=5 * .25 / 6)
    if change == "area":
        section["properties"]["Asy"] *= .9
    elif change == "missing-A":
        del section["properties"]["A"]
    elif change in ("bool", "nan", "inf"):
        section["properties"]["Asy"] = {"bool": True, "nan": float("nan"), "inf": float("inf")}[change]
    elif change == "duplicate":
        section["Asy"] = .1
    else:
        section["shape"] = {"kind": "Box", "B": 500., "H": 500., "T": 10.}
    with pytest.raises((AnalysisCapabilityError, ValueError)):
        compile_numeric_sections(root, model)
    assert (root / "SDATA.SAT").read_bytes() == payloads["SDATA.SAT.precompile"]


def test_explicit_rectangle_properties_are_cast_once_without_changing_geometry(solved):
    root, model, payloads = rectangular_source(solved)
    before = bytearray(payloads["SDATA.SAT.precompile"])
    member = _members(before, model)["c0-0-1"]
    # Isolate the observed SDK path: a physical shape's computed inertia can
    # differ by an ULP from rounding the authored SI property once.
    offset = member["offset"] + 128
    bits = struct.unpack_from("<I", before, offset)[0]
    struct.pack_into("<I", before, offset, bits + 1)
    (root / "SDATA.SAT").write_bytes(before)
    original = copy.deepcopy(model)
    assert has_explicit_rectangular_sections(model)
    assert not has_numeric_sections(model)
    evidence = compile_numeric_sections(root, model)
    after = (root / "SDATA.SAT").read_bytes()
    assert model == original
    assert evidence["carrier"]["physicalShapeDimensionsPreserved"] is True
    assert struct.unpack_from("<I", after, offset)[0] == bits
    allowed = {i for row in evidence["members"].values() for i in range(row["byteOffset"], row["byteOffset"] + 16)}
    assert {i for i, (a, b) in enumerate(zip(before, after)) if a != b} <= allowed


@pytest.mark.parametrize("change", ("property", "dimensions", "duplicate"))
def test_rectangular_compilation_cannot_hide_a_physical_section_error(solved, change):
    root, model, payloads = rectangular_source(solved)
    if change == "property":
        model["sections"][0]["properties"]["Iy"] *= 1.01
    elif change == "dimensions":
        model["sections"][0]["shape"]["B"] = 501.
    else:
        model["sections"][0]["Iy"] = .1
    with pytest.raises(ValueError, match="differs|Conflicting"):
        compile_numeric_sections(root, model)
    assert (root / "SDATA.SAT").read_bytes() == payloads["SDATA.SAT.precompile"]


def test_precision_compilation_does_not_enable_unreviewed_shape_or_rigid_paths(solved):
    _, model, _ = rectangular_source(solved)
    model["analysis_control"]["rigid_offsets"] = True
    assert not has_explicit_rectangular_sections(model)
    model["analysis_control"]["rigid_offsets"] = False
    model["sections"][0]["shape"] = {"kind": "Box", "B": 500., "H": 500., "T": 10.}
    assert not has_explicit_rectangular_sections(model)


@pytest.mark.parametrize("change", ["model", "solved-property", "receipt", "missing-member", "compiled-input"])
def test_receipt_cannot_certify_changed_models_or_incomplete_native_consumption(solved, change):
    root, model, payloads = solved
    evidence = compile_numeric_sections(root, model)
    (root / "DATA.SAT").write_bytes(payloads["DATA.SAT"])
    if change == "model":
        model["sections"][0]["properties"]["Iy"] *= 1.5
    elif change == "solved-property":
        blob = bytearray(payloads["DATA.SAT"])
        offset = _members(blob, model)["c0-0-1"]["offset"] + 128
        struct.pack_into("<f", blob, offset, 1.)
        (root / "DATA.SAT").write_bytes(blob)
    elif change == "compiled-input":
        (root / "SDATA.SAT.compiled").write_bytes(payloads["SDATA.SAT.precompile"])
    else:
        if change == "receipt":
            evidence["members"]["c0-0-1"]["sourceSectionId"] = "unrelated"
        else:
            evidence["members"].pop("c0-0-1")
        (root / "native-section-compilation.json").write_text(json.dumps(evidence), encoding="utf-8")
    with pytest.raises(ValueError):
        verify_numeric_sections(root, model)


@pytest.mark.parametrize("change", ["geometry", "record-kind", "duplicate-pointer", "truncated"])
def test_unknown_native_layout_never_gets_numeric_property_substitution(solved, change):
    root, model, payloads = solved
    blob = bytearray(payloads["SDATA.SAT.precompile"])
    item = _members(blob, model)["c0-0-1"]
    if change == "geometry":
        struct.pack_into("<f", blob, item["offset"] + 24, 99.)
    elif change == "record-kind":
        struct.pack_into("<f", blob, item["offset"] + 136, 26.)
    elif change == "duplicate-pointer":
        blob[404:408] = blob[400:404]
    else:
        blob = blob[:10000]
    (root / "SDATA.SAT").write_bytes(blob)
    with pytest.raises(ValueError):
        compile_numeric_sections(root, model)


def test_custom_properties_require_the_calibrated_shear_area_and_no_geometric_claim(solved):
    _, model, _ = solved
    section = copy.deepcopy(model["sections"][0])
    props = pkpm_numeric_section_properties(section)
    assert props["Asy"] == props["Asz"] == props["A"] * 5 / 6
    section["properties"]["Asy"] *= .5
    with pytest.raises(Exception, match="Asy=Asz"):
        pkpm_numeric_section_properties(section)
    section = copy.deepcopy(model["sections"][0])
    section["width"] = 500
    with pytest.raises(Exception, match="geometric overrides"):
        pkpm_numeric_section_properties(section)


def test_unused_numeric_section_after_edit_does_not_request_native_compilation(solved):
    _, model, _ = solved
    model["sections"].append({"id": "geometric", "type": "rectangular", "shape": {"kind": "Rectangle", "B": 500, "H": 500}})
    assert has_numeric_sections(model) is True
    for member in model["elements"]:
        member["section"] = "geometric"
    assert has_numeric_sections(model) is False
