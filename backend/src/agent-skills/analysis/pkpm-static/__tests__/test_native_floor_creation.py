from pathlib import Path
from types import SimpleNamespace
import importlib.util
import sys

import pytest


@pytest.fixture
def converter(monkeypatch):
    skill = Path(__file__).resolve().parents[1]
    monkeypatch.syspath_prepend(str(skill))
    monkeypatch.setitem(sys.modules, "APIPyInterface", SimpleNamespace(
        SteelGrade=SimpleNamespace(Q355=355), ConcreteGrade=SimpleNamespace(C30=30)))
    spec = importlib.util.spec_from_file_location("pkpm_floor_converter_test", skill / "pkpm_converter.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def create_floor(converter):
    return converter._create_standard_floor


@pytest.mark.parametrize("initial_count", (0, 1))
def test_empty_and_default_floor_projects_create_independent_stories(create_floor, initial_count):
    class Model:
        count = initial_count

        def GetStandFloorCount(self):
            return self.count

        def AddStandFloor(self):
            self.count += 1
            return self.count

    model = Model()
    assert [create_floor(model, story) for story in (1, 2, 3)] == [1, 2, 3]
    assert model.count == 3


def test_unexpected_existing_floors_are_not_reused(create_floor):
    with pytest.raises(RuntimeError, match="count"):
        create_floor(SimpleNamespace(GetStandFloorCount=lambda: 2), 1)


def test_failed_native_creation_is_rejected(create_floor):
    with pytest.raises(RuntimeError, match="independent"):
        create_floor(SimpleNamespace(GetStandFloorCount=lambda: 0, AddStandFloor=lambda: 1), 1)


@pytest.mark.parametrize("family,label,expected", (("steel", "Elastic steel", []),
                         ("concrete", "Elastic concrete", []), ("steel", "Q355", [355]), ("concrete", "C30", [30])))
def test_custom_elastic_labels_need_no_inferred_grade_but_known_grades_are_preserved(converter, family, label, expected):
    calls = []
    member = SimpleNamespace(SetSteelGrade=calls.append, SetConcreteGrade=calls.append)
    converter._apply_member_grade(member, {"id": "e1", "material": "m1"}, {"m1": label}, family, allow_ungraded=True)
    assert calls == expected


def test_unverified_standard_grade_is_still_rejected(converter):
    with pytest.raises(Exception, match="Unsupported PKPM steel grade"):
        converter._apply_member_grade(None, {"id": "e1", "material": "m1"}, {"m1": "Unknown"}, "steel")
