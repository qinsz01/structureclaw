# StructureClaw (next)

A structural-engineering agent with one loop, six tools and an automatic evidence ledger. The language model does the engineering reasoning. The verified StructureClaw engine does the mechanics. The ledger records where every number came from.

## Layout

| Path | Contents |
|---|---|
| `src/` | The agent: model client (`llm.ts`), loop (`agent.ts`), tools (`tools.ts`), evidence (`evidence.ts`), session state (`session.ts`), engine bridge (`engine.ts`), system prompt (`prompt.md`), CLI (`cli.ts`) |
| `skills/` | Reference notes the agent reads on demand |
| `engine/` | The analysis engine, copied verbatim from StructureClaw; see `engine/SOURCE.md` |
| `test/` | Engine, evidence and loop tests |

## Tools

| Tool | Purpose | Recorded automatically |
|---|---|---|
| `read_input` | Read an attachment, or the current model | File hash |
| `read_reference` | Read a note in `skills/` | — |
| `write_model` | Write or patch a StructureModelV2 model | Version, validation, which numbers trace to the inputs |
| `restore_model` | Make an earlier version current | Version change |
| `run_analysis` | Solve the current model | Run ID, model hash, solver version, full results |
| `query_results` | Read displacements, reactions, section forces | Every value returned |

When the agent answers, every reported quantity is checked against the values `query_results` returned, and every run ID against the runs that exist. These checks are recorded, not enforced as gates. The only hard rule is that an invalid model cannot be solved.

## Setup

```sh
npm install
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r engine/python/agent-skills/analysis/runtime/requirements.txt
npm run check && npm test
```

## Running a task

Put the model settings in `llm.local.json` (ignored by git):

```json
{ "baseUrl": "https://open.bigmodel.cn/api/paas/v4", "apiKey": "...", "model": "glm-5.3-flash",
  "retryBody": { "thinking": { "type": "disabled" } } }
```

`retryBody` is optional: request fields for the one retry after a reply ran out of output while reasoning.

Then run a case directory that holds `public/t1`, `public/t2`, …:

```sh
npm run task -- path/to/case --out runs/case
```

The session directory holds `ledger.jsonl` (evidence), `llm-calls.jsonl` (every model call), `models/` (each model version), `runs/` (each analysis), `inputs/` (archived attachments) and `turns/*/answer.txt`.
