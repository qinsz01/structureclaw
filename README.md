# StructureClaw (next)

A structural-engineering agent with one loop, seven tools and an automatic evidence ledger. The language model does the engineering reasoning. The verified StructureClaw engine does the mechanics. The ledger records where every number came from.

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
| `run_python` | Run a script that uses the same tools through `sclaw`, for bulk work | The same records as the tools it calls |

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

## Web workspace

After the setup above, keep the same ignored `llm.local.json`, then run:

```sh
npm ci --prefix frontend && npm run web:build
npm run web
```

Open **http://127.0.0.1:3000**. The Node HTTP server serves the exported Next.js
frontend and the API on the same origin, listening only on `127.0.0.1`.
`SCLAW_WEB_PORT` changes the port; `SCLAW_WEB_DATA` changes the default
`web-data/` conversation directory. `SCLAW_LLM_CONFIG` selects another local
configuration file. Model settings are read-only in the UI: only the model name
and endpoint are returned, never the API key. Restart the service after editing
settings.

Conversations, selected attachments, tool progress, answers, model versions and
analysis results persist on disk. A browser disconnect does not cancel a turn;
reopen the conversation to follow it. A service interruption marks the unfinished
turn as failed; send a new message to continue from the last complete model-call
checkpoint. There is one active turn per conversation. Deleting a conversation
removes its data directory.

Each message can include files up to 20 MB each. JSON, text and supported images
are passed to the kernel unchanged. PDFs retain the original file and, when
`pdftotext` is installed (for example `apt install poppler-utils`), an extracted
text attachment. Scanned PDFs need OCR or page images; extraction failures are
shown explicitly. Other binary formats remain available to the kernel's Python
tool. The viewer uses the selected run's archived model, labels its version and
case, and only enables result views supported by actual solver output. There are
no database, provider-configuration, review, capability or task-queue pages.

Validation uses a scripted local model provider; no real credentials are needed:

```sh
npm run check && npm test
npm --prefix frontend run type-check && npm --prefix frontend run lint
npm --prefix frontend run test:run && npm run web:build
npm --prefix frontend run test:e2e
```

The browser smoke test needs Playwright Chromium (`cd frontend && npx playwright
install chromium` on first use). It starts its own loopback server and temporary
conversation directory and uses the real local analysis engine. Frontend
provenance is recorded in `frontend/SOURCE.md`.
