"""Validates a StructureModelV2 model and returns it exactly as the analysis engine normalizes it.

The engine hashes `model.model_dump(mode='json', exclude_unset=True)` of the validated model as its
normalized input; validation can add section diagnostics or canonicalize a section type. Storing
this form keeps each saved model version identical to what the engine solves.
Reads {"model": ...} on stdin and prints {"ok": true, "model": ...} or {"ok": false, "errors": [...]}.
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'engine/python/skill-shared/python'))
from pydantic import ValidationError  # noqa: E402
from structure_protocol.runtime import _ensure_v2_if_needed  # noqa: E402
from structure_protocol.structure_model_v2 import StructureModelV2  # noqa: E402


def main():
    payload = json.loads(sys.stdin.read())['model']
    try:
        model = StructureModelV2.model_validate(_ensure_v2_if_needed(payload))
    except ValidationError as error:
        errors = [{'loc': [str(part) for part in row['loc']], 'msg': row['msg']} for row in error.errors(include_context=False)]
        print(json.dumps({'ok': False, 'errors': errors}, ensure_ascii=False))
        return
    except (ValueError, TypeError) as error:
        print(json.dumps({'ok': False, 'errors': [{'loc': [], 'msg': str(error)}]}, ensure_ascii=False))
        return
    print(json.dumps({'ok': True, 'model': model.model_dump(mode='json', exclude_unset=True)}, ensure_ascii=False))


if __name__ == '__main__':
    main()
