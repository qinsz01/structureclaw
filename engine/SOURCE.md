# Engine source

The original files under `engine/` were byte-for-byte copies from StructureClaw commit `26fb9148` (branch `verify/freeze-20261111`, derived from `structureclaw/structureclaw`). They were exported with `git archive`, so the initial export matched that commit exactly. Local changes are listed below.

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

Local changes on 2026-11-23: preserve aliases of coalesced OpenSees member-load positions; integrate near-coincident piecewise-linear load knots without tiny stiffness elements; retry transient availability-probe timeouts without caching them; preserve ordinary receipts in the YJK subdivision compiler; encode descriptive project titles as safe native filenames before SDK calls. Synthetic regressions cover two- and three-dimensional mechanics, subdivision ownership/releases, probe caching and Windows filename boundaries. These changes do not change authored physical models.

Sync on 2026-12-18: brought the engine up to the StructureClaw analysis runtime used by the research150 benchmark (commit `b1b084d6`, ten commits after `40077e64`, which already carried the 2026-11-23 changes). Added: explicit finite-shear elastic beams, a verified Euler P-Delta static path, ground springs (linear or compression-only) and independent nodal load histories in OpenSees, and strict JSON for validation failures. Each file was merged three ways against `40077e64`, so the local changes above are kept; `worker.py` takes the runtime's JSON form of validation details. The JSON schema export in `backend/src/engineering/` is not part of this tree.
