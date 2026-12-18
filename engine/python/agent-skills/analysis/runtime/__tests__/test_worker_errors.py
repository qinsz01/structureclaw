"""Validation failures must remain structured worker failures, including validator context."""
import importlib.util
import json
from pathlib import Path

import pytest
from pydantic import BaseModel, ValidationError, field_validator


def load_worker():
    spec = importlib.util.spec_from_file_location(
        "analysis_worker_error_contract", Path(__file__).resolve().parents[1] / "worker.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class CheckedInput(BaseModel):
    value: int

    @field_validator("value")
    @classmethod
    def check_physical_input(cls, value):
        if value < 0:
            raise ValueError("Physical input rejected / 物理输入被拒绝")
        return value


@pytest.mark.parametrize(
    "source,kind,message",
    [
        ({"value": -1}, "value_error", "Physical input rejected"),
        ({"value": "invalid"}, "int_parsing", "valid integer"),
        ({}, "missing", "Field required"),
    ],
)
def test_validation_failure_is_json_and_preserves_rejection(source, kind, message, capsys):
    worker = load_worker()
    with pytest.raises(ValidationError) as caught:
        CheckedInput.model_validate(source)
    worker._handle_validation_error(caught.value)
    result = json.loads(capsys.readouterr().out)
    assert result["ok"] is False
    assert result["errorCode"] == "VALIDATION_ERROR"
    assert result["statusCode"] == 422
    detail = result["detail"][0]
    assert detail["loc"] == ["value"]
    assert detail["type"] == kind
    assert message in detail["msg"]
    # Validator context, if kept, must already be plain JSON.
    assert isinstance(detail.get("ctx", {}), dict)
