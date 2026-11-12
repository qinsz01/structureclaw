import copy
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parents[4] / "skill-shared" / "python"))
from commercial_context import project_commercial_model, build_native_design_context
from commercial_context import attach_native_result_set


def test_native_result_set_projects_one_job_without_mutating_source_or_cross_case_contamination():
    model = {"load_cases": [{"id": "D"}, {"id": "L"}],
             "load_combinations": [{"id": "U", "factors": {"D": 1.2, "L": 1.4}}]}
    source_result = {"caseResults": {"D": {"value": 2}, "L": {"value": 3}}, "summary": {"nativeProject": "owned.jws"}}
    before = copy.deepcopy(source_result)
    def select(output, cases, combo):
        value = sum(output["caseResults"][key]["value"] * (combo["factors"][key] if combo else 1) for key in cases)
        output["caseResults"]["D"]["value"] = 999
        output.update(value=value, selectedResult={"kind": "combination" if combo else "case", "id": combo["id"] if combo else cases[0]})
        return output
    params = {"_internalResultSelections": [{"key": f"{kind}:{identity}", "kind": kind, "id": identity}
              for kind, identity in [("case", "D"), ("case", "L"), ("combination", "U")]]}
    result = attach_native_result_set(source_result, model, params, select)
    entries = result["nativeResultSet"]["results"]
    assert entries["case:D"]["data"]["value"] == 2
    assert entries["case:L"]["data"]["value"] == 3
    assert entries["combination:U"]["data"]["value"] == pytest.approx(6.6)
    assert "caseResults" not in entries["case:D"]["data"]
    assert source_result == before


def source():
    return {"materials": [{"id": "C", "category": "concrete", "grade": "C30", "E": 30000,
                           "nu": .2, "G": 12500, "rho": 2500, "design": {"fc": 14.3}}],
            "sections": [{"id": "S", "type": "custom", "properties": {"A": .1, "Iy": .01}}],
            "elements": [{"id": "B", "section": "S", "material": "C", "rebar_grade": "HRB400",
                          "design": {"l0": 3000}, "extra": {"stiffness_factor": .5}}]}


@pytest.mark.parametrize("engine", ["pkpm", "yjk"])
def test_only_known_design_fields_are_projected_without_changing_source(engine):
    model = source()
    before = copy.deepcopy(model)
    projection = project_commercial_model(model, engine)
    assert model == before
    assert projection["analysisModel"]["materials"][0]["G"] == 12500
    assert "design" not in projection["analysisModel"]["materials"][0]
    assert "rebar_grade" not in projection["analysisModel"]["elements"][0]
    assert projection["analysisModel"]["elements"][0]["extra"] == {"stiffness_factor": .5}
    assert projection["designInputs"]["fields"]["materials.C.design"] == {"fc": 14.3}
    assert projection["designInputs"]["fields"]["elements.B.rebar_grade"] == "HRB400"
    changed = copy.deepcopy(model)
    changed["materials"][0]["design"]["fc"] = 19.1
    next_projection = project_commercial_model(changed, engine)
    assert projection["analysisModelHash"] == next_projection["analysisModelHash"]
    assert projection["sourceModelHash"] != next_projection["sourceModelHash"]
    assert projection["designInputsHash"] != next_projection["designInputsHash"]


def test_unknown_physics_disguised_as_design_is_not_silently_removed():
    model = source()
    model["materials"][0]["design"]["G"] = 2
    with pytest.raises(ValueError, match="Unknown design fields"):
        project_commercial_model(model, "pkpm")


@pytest.mark.parametrize("engine", ["pkpm", "yjk"])
def test_density_source_is_preserved_as_evidence_while_canonical_mass_density_reaches_solver(engine):
    model = source()
    model["materials"][0].update(rho=25*(1000/9.80665), extra={
        "source": "accepted proposal", "densityInput": {"value": 25, "unit": "kN/m3"}})
    before = copy.deepcopy(model)
    result = project_commercial_model(model, engine)
    assert model == before
    assert result["analysisModel"]["materials"][0]["rho"] == model["materials"][0]["rho"]
    assert "extra" not in result["analysisModel"]["materials"][0]
    assert result["inputEvidence"]["materials.C.extra.densityInput"] == {"value": 25, "unit": "kN/m3"}
    assert result["inputEvidence"]["materials.C.extra.source"] == "accepted proposal"
    model["materials"][0]["rho"] = 2500
    with pytest.raises(ValueError, match="density source conflicts"):
        project_commercial_model(model, engine)


@pytest.mark.parametrize("engine", ["pkpm", "yjk"])
def test_material_source_narrative_is_retained_without_overriding_physics(engine):
    model = source()
    model["materials"][0]["extra"] = {"provenance": "user-confirmed material values"}
    before = copy.deepcopy(model)
    result = project_commercial_model(model, engine)
    assert model == before
    assert result["inputEvidence"]["materials.C.extra.provenance"] == "user-confirmed material values"
    assert "extra" not in result["analysisModel"]["materials"][0]
    model["materials"][0]["extra"] = {"provenance": {"stiffness_factor": .5}}
    retained = project_commercial_model(model, engine)["analysisModel"]
    assert retained["materials"][0]["extra"] == {"provenance": {"stiffness_factor": .5}}


@pytest.mark.parametrize("engine", ["pkpm", "yjk"])
def test_confirmed_section_evidence_is_archived_without_becoming_a_native_physical_override(engine):
    model = source()
    confirmation = {"clarificationId": "answered-question", "candidateIds": ["shown-dimensions"]}
    model["sections"] = [{"id": "S", "type": "rectangular", "shape": {"kind": "rectangular", "B": 200, "H": 300},
                          "extra": {"provenance": {"shape": "user"}, "confirmation": confirmation,
                                    "source": "assistant proposal accepted by user"}}]
    before = copy.deepcopy(model)
    result = project_commercial_model(model, engine)
    assert model == before
    assert result["inputEvidence"]["sections.S.extra.confirmation"] == confirmation
    assert "extra" not in result["analysisModel"]["sections"][0]
    assert result["inputEvidence"]["sections.S.extra.provenance"] == {"shape": "user"}
    if engine == "pkpm":
        from native_model_contract import pkpm_section_shape
        assert pkpm_section_shape(result["analysisModel"]["sections"][0]) == {"kind": "Rectangle", "B": 200, "H": 300}
    # The canonical confirmation boundary also accepts a receipt-only binding
    # when its section/field has exactly one matching numeric candidate. This
    # projection archives that reference; it does not resolve or certify it.
    del model["sections"][0]["extra"]["confirmation"]["candidateIds"]
    legacy = project_commercial_model(model, engine)
    assert legacy["inputEvidence"]["sections.S.extra.confirmation"] == {"clarificationId": "answered-question"}
    assert model["sections"][0]["extra"]["confirmation"] == {"clarificationId": "answered-question"}
    model["sections"][0]["extra"]["confirmation"]["candidateIds"] = []
    with pytest.raises(ValueError, match="section confirmation evidence"):
        project_commercial_model(model, engine)


@pytest.mark.parametrize("engine", ["pkpm", "yjk"])
def test_canonical_design_basis_and_requested_checks_survive_the_elastic_projection(engine):
    from structure_protocol.design_properties import MaterialDesign, MemberDesign
    model = source()
    model["materials"][0]["design"] = MaterialDesign(fc=14.3, basis={"fc": "confirmed design input"}).model_dump(exclude_none=True)
    model["elements"][0]["design"] = MemberDesign(l0=3000, requested_checks=["beam-flexure"],
                                                basis={"l0": "confirmed effective length"}).model_dump(exclude_none=True)
    before = copy.deepcopy(model)
    result = project_commercial_model(model, engine)
    assert model == before
    for collection, identity in (("materials", "C"), ("elements", "B")):
        assert result["designInputs"]["fields"][f"{collection}.{identity}.design"] == before[collection][0]["design"]
        assert "design" not in result["analysisModel"][collection][0]


@pytest.mark.parametrize("engine", ["pkpm", "yjk"])
def test_characteristic_compressive_strength_is_retained_without_changing_elastic_properties(engine):
    model = source()
    model["materials"][0]["fck"] = 30.
    before = copy.deepcopy(model)
    projected = project_commercial_model(model, engine)
    assert model == before
    assert projected["designInputs"]["fields"]["materials.C.fck"] == 30.
    elastic = projected["analysisModel"]["materials"][0]
    assert "fck" not in elastic
    assert {key: elastic[key] for key in ("E", "G", "nu", "rho")} == {
        "E": 30000, "G": 12500, "nu": .2, "rho": 2500,
    }
    changed = copy.deepcopy(model)
    changed["materials"][0]["fck"] = 35.
    next_projection = project_commercial_model(changed, engine)
    assert projected["analysisModelHash"] == next_projection["analysisModelHash"]
    assert projected["designInputsHash"] != next_projection["designInputsHash"]
    assert projected["sourceModelHash"] != next_projection["sourceModelHash"]


def test_numeric_carrier_and_missing_rebar_cannot_be_used_for_native_design(tmp_path):
    model = source()
    projection = project_commercial_model(model, "yjk")
    project = tmp_path / "model.yjk"
    project.write_bytes(b"native-model")
    context = build_native_design_context(model, projection, native_project=str(project),
        parameters={"design": {"requested": True, "mode": "check-provided", "code": "GB50010-2010"}},
        representation={"analysisOnly": True})
    reasons = {row["reason"] for row in context["missingInputs"]}
    assert "physical-design-geometry-required" in reasons
    assert "confirmed-existing-reinforcement-required" in reasons
    assert "analysis-reference-carrier-not-design-geometry" in reasons
    assert context["nativeProjectSha256"]
    assert context["status"] == "needs-input"
    assert context["eligibleForConclusion"] is False


def test_plain_analysis_does_not_request_native_design(tmp_path):
    model = source()
    context = build_native_design_context(model, project_commercial_model(model, "pkpm"),
        native_project=str(tmp_path / "model.JWS"), parameters={})
    assert context["status"] == "not-requested"
    assert context["nativeProjectSha256"] is None


def _normalized_section():
    from structure_protocol.structure_model_v2 import SectionV2
    from structure_protocol.section_properties import validate_section_physics
    section = SectionV2(id='s', name='rectangle', type='rectangular',
                        shape={'kind':'rectangular','B':300,'H':600})
    validate_section_physics(section)
    return section.model_dump(exclude_unset=True)


@pytest.mark.parametrize("engine", ["pkpm", "yjk"])
def test_normalized_geometry_provenance_is_archived_without_changing_solver_physics(engine):
    from native_model_contract import validate_pkpm_sections
    model = {'sections': [_normalized_section()]}
    before = copy.deepcopy(model)
    projected = project_commercial_model(model, engine)
    assert model == before
    physical = copy.deepcopy(before)
    extra = physical['sections'][0].pop('extra')
    assert {key: value for key, value in projected['analysisModel'].items() if key != 'analysis_control'} == physical
    assert projected['inputEvidence'] == {f'sections.s.extra.{key}': value for key, value in extra.items()}
    assert set(projected['analysisModel']['analysis_control'].values()) == {False}
    if engine == 'pkpm':
        validate_pkpm_sections(projected['analysisModel'])


@pytest.mark.parametrize("defect", ['method','shape','value','missing','duplicate','unknown-field','hidden-conflict'])
@pytest.mark.parametrize("engine", ["pkpm", "yjk"])
def test_stale_provenance_is_advisory_and_preserves_numerical_properties(engine, defect):
    model = {'sections': [_normalized_section()]}
    section = model['sections'][0]
    claim = section['extra']['derived_properties']
    if defect == 'method': claim['method'] = 'trust-me'
    if defect == 'shape': claim['shape']['H'] = 700
    if defect == 'value': section['properties']['J'] *= 2
    if defect == 'missing': section['properties'].pop('A')
    if defect == 'duplicate': claim['fields'].append('A')
    if defect == 'unknown-field': claim['fields'].append('G')
    if defect == 'hidden-conflict':
        claim['fields'] = ['A']
        section['properties']['Iy'] *= 2
    from structure_protocol.section_properties import validate_derived_section_metadata, validate_section_physics
    from structure_protocol.structure_model_v2 import SectionV2
    before = copy.deepcopy(model)
    projected = project_commercial_model(model, engine)
    assert model == before
    projected_section = projected['analysisModel']['sections'][0]
    # The advisory record can move to inputEvidence; every authored physical
    # field must retain its exact value, including a conflicting numeric cache.
    assert {key: value for key, value in projected_section.items() if key != 'extra'} == {
        key: value for key, value in section.items() if key != 'extra'}
    archived = {key.removeprefix('sections.s.extra.'): value
                for key, value in projected['inputEvidence'].items()}
    remaining = projected_section.get('extra', {})
    assert not set(archived) & set(remaining)
    assert {**archived, **remaining} == before['sections'][0]['extra']
    assert set(archived) == ({'derived_properties'} if defect in {'value', 'hidden-conflict'} else set())
    assert set(projected['analysisModel']['analysis_control'].values()) == {False}
    if defect != 'hidden-conflict':
        assert validate_derived_section_metadata(section)['severity'] == 'warning'
    else:
        normalized = SectionV2.model_validate(section)
        validate_section_physics(normalized)
        assert normalized.properties['Iy'] == section['properties']['Iy']
        assert normalized.extra['property_geometry_delta']['Iy'] == pytest.approx(100)


def test_accepted_provenance_does_not_open_other_section_extensions():
    from native_model_contract import validate_pkpm_sections
    model = {'sections': [_normalized_section()]}
    model['sections'][0]['extra']['stiffness_override'] = .5
    with pytest.raises(Exception, match='no accepted native calibration'):
        validate_pkpm_sections(model)


@pytest.mark.parametrize("engine", ["pkpm", "yjk"])
def test_known_section_input_records_are_lossless_and_do_not_affect_elastic_identity(engine):
    section = _normalized_section()
    section['extra'].update({
        'provenance': {'shape': 'user', 'properties': 'geometry', 'propertyFields': {'A': 'geometry'}},
        'evidence': {'properties.A': {'evidenceId': 'uploaded-table', 'path': 'row.2.A', 'unit': 'm2'}},
        'rules': {'properties.Iy': {'sourceSectionId': 's', 'sourceField': 'properties.Iy',
                                    'factor': 1, 'statement': 'same confirmed section'}},
        'discarded_table_properties': {'A': .01},
        'discarded_nonuser_properties': {'J': .0001},
        'property_geometry_delta': {'Iy': 0},
        'section_diagnostics': [{'code': 'SECTION_CATALOG_LABEL', 'severity': 'info',
                                 'message': {'en': 'Input label', 'zh': '输入标签'}}],
    })
    model = {'sections': [section]}
    before = copy.deepcopy(model)
    result = project_commercial_model(model, engine)
    assert model == before
    assert result['inputEvidence'] == {f'sections.s.extra.{key}': value for key, value in section['extra'].items()}
    expected = {key: value for key, value in section.items() if key != 'extra'}
    assert result['analysisModel']['sections'] == [expected]
    changed = copy.deepcopy(model)
    changed['sections'][0]['extra']['evidence']['properties.A']['evidenceId'] = 'another-input-record'
    next_result = project_commercial_model(changed, engine)
    assert next_result['analysisModelHash'] == result['analysisModelHash']
    assert next_result['sourceModelHash'] != result['sourceModelHash']


@pytest.mark.parametrize("engine", ["pkpm", "yjk"])
@pytest.mark.parametrize("field", ['A', 'Iy', 'Iz', 'J'])
def test_archived_section_cache_never_restores_or_hides_changed_authored_physics(engine, field):
    model = {'sections': [_normalized_section()]}
    original = project_commercial_model(model, engine)
    model['sections'][0]['properties'][field] *= 2
    before = copy.deepcopy(model)
    changed = project_commercial_model(model, engine)
    assert model == before
    assert changed['analysisModel']['sections'][0]['properties'] == before['sections'][0]['properties']
    assert changed['analysisModelHash'] != original['analysisModelHash']
    assert changed['sourceModelHash'] != original['sourceModelHash']


@pytest.mark.parametrize("engine", ["pkpm", "yjk"])
@pytest.mark.parametrize("record", [
    {'provenance': {'shape': 'user', 'stiffness_override': .5}},
    {'evidence': {'properties.A': {'evidenceId': 'table', 'path': 'A', 'stiffness_override': .5}}},
    {'rules': {'properties.A': {'sourceSectionId': 's', 'sourceField': 'properties.A',
                               'factor': 1, 'statement': 'same', 'stiffness_override': .5}}},
    {'discarded_table_properties': {'unmapped_stiffness': .5}},
    {'stiffness_override': .5},
])
def test_unknown_section_extensions_reach_the_existing_native_rejection(engine, record):
    from native_model_contract import validate_pkpm_sections
    model = {'sections': [_normalized_section()]}
    model['sections'][0]['extra'].update(copy.deepcopy(record))
    before = copy.deepcopy(model)
    projected = project_commercial_model(model, engine)
    assert model == before
    for key, value in record.items():
        assert projected['analysisModel']['sections'][0]['extra'][key] == value
        assert f'sections.s.extra.{key}' not in projected['inputEvidence']
    with pytest.raises(Exception, match='no accepted native calibration'):
        validate_pkpm_sections(projected['analysisModel'])
