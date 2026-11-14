# Engine source

The files under `engine/` are byte-for-byte copies from StructureClaw commit `26fb9148` (branch `verify/freeze-20261111`, derived from `structureclaw/structureclaw`). They were exported with `git archive`, so they match the commit exactly.

| Here | Original path |
|---|---|
| `python/agent-skills/analysis/` | `backend/src/agent-skills/analysis/` |
| `python/agent-skills/code-check/` | `backend/src/agent-skills/code-check/` |
| `python/agent-skills/data-input/` | `backend/src/agent-skills/data-input/` |
| `python/agent-skills/material/` | `backend/src/agent-skills/material/` |
| `python/skill-shared/python/` | `backend/src/skill-shared/python/` |
| `python/providers/catalog.yaml` | `backend/src/providers/catalog.yaml` |
| `ts/*.ts` | `backend/src/engineering/` (result recovery and its imports) |

The Python tree keeps its original relative layout, because the workers locate their modules from it. Only the Python sources, their tests and data were kept. The old agent's TypeScript glue (`*.ts`, `*.mjs`) and its skill notes (`*.md`) were left out.

Verification on 2026-11-12:

- Replaying the analysis request of old task STD-810 through `python/agent-skills/analysis/runtime/worker.py` reproduced the recorded displacements, member end forces and reactions exactly (difference 0).
- `ts/result-data.ts` reproduced the recorded member section forces exactly.

The engine was written by the StructureClaw contributors. See the original repository history for authorship. The MIT license and its copyright notice apply.

Local change on 2026-11-14: the shared member mesh compiler optionally connects axial beam nodes, including YJK's inclined-column plan joints, enabled only by YJK, with native segment geometry/property audits and physical result/self-weight restoration retained; added subdivision acceptance and rejection tests.
