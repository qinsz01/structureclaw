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

## Install and start

With Node.js 22+ and npm:

```sh
npm install -g @structureclaw/structureclaw@latest
sclaw doctor
sclaw start
```

Without Node.js, use the user-level bootstrap installer from this checkout:

```sh
bash scripts/install.sh
# China mirrors:
bash scripts/install.sh --cn
```

Windows PowerShell:

```powershell
.\scripts\install.ps1
# China mirrors:
.\scripts\install.ps1 -Cn
```

The installer reuses Node.js 22+ or downloads a user-local Node.js 24 with a
SHA-256 check, installs the npm package, updates the user PATH and runs doctor.
`doctor` installs uv if needed, prepares Python 3.12 and the analysis dependencies,
and asks for the API base URL, model and API key. Key input is hidden and the
configuration file has mode 600 on POSIX. Windows permissions follow the user's
profile ACL. For unattended setup, point `SCLAW_LLM_CONFIG` at a private JSON file
with `baseUrl`, `model`, `apiKey` (plus optional model request settings), or supply
`SCLAW_LLM_BASE_URL`, `SCLAW_LLM_MODEL`, `SCLAW_LLM_API_KEY` through the environment.
An existing web configuration always takes priority.

Open **http://127.0.0.1:31415**, or the address printed by start. The service runs
in the background and listens only on `127.0.0.1`. Use `sclaw start --port 32000`
or `SCLAW_WEB_PORT` to change the port. Starting again prints the existing address.

```sh
sclaw status
sclaw logs
sclaw logs --follow
sclaw stop
sclaw run path/to/case                  # public/t1, public/t2, …
sclaw run path/to/case --out path/to/output --max-calls 30
sclaw help
sclaw version
```

Use `sclaw_cn` for the same commands with the old npm and PyPI mirror defaults
(npmmirror and Tsinghua). uv still uses Astral's installer; release and Python
downloads use the ghfast GitHub proxy in cn mode. Explicit mirror environment
variables take priority. No database or external infrastructure is required.

Runtime files go under `~/.structureclaw/` (`SCLAW_DATA_DIR` overrides it):
`.venv/`, downloaded `python/` and `uv/` when needed, `cache/uv/`,
`web-data/llm.json`, conversations and attachments in `web-data/`, `server.pid`,
`server.log`, and case outputs under `runs/`. The installation directory is never
written at runtime. If a source checkout has no frontend build, start copies the
frontend to the runtime directory and builds it there; npm packages include the
built frontend. Outside a Git checkout, `run` records `sutCommit` as null.

`SCLAW_WEB_DATA` can select another conversation directory; model settings always
live at `<web-data>/llm.json`. Web settings edits apply to subsequent turns and
survive restarts. The API returns whether the key is set, never the key itself.
`SCLAW_PYTHON` and `SCLAW_SCRIPT_PYTHON` can override the two runtime interpreters.

For development, run `npm ci`, `uv venv --python 3.12 .venv`,
`uv pip install --python .venv/bin/python -r engine/python/agent-skills/analysis/runtime/requirements.txt`,
and `npm ci --prefix frontend && npm run web:build`. Keep model settings in an
ignored `llm.local.json`, then use `npm run web` (port 3000) or
`npm run task -- path/to/case --out runs/case`. On Windows the interpreter is
`.venv\Scripts\python.exe`. `npm pack` rebuilds the frontend automatically
using the development dependencies installed above; it does not publish the package.

Commercial `--variant codegen` runs on the licensed Windows host, with
`SCLAW_CODEGEN_PKPM_PYTHON` / `SCLAW_CODEGEN_YJK_PYTHON` set to the vendor interpreters and
`SCLAW_VENDOR_DOCS` to an external directory holding `pkpm/` and `yjk/`: the vendors' public
repositories ([YJKAPI Python](https://gitee.com/yjk-opensource/yjkapi_-python) branch `8.0`,
[PKPM API](https://gitee.com/pkpmgh/pkpm-official---api-release)) with their docs and examples,
kept outside Git and npm. Nothing from our adapters is supplied.

Each script uses a Python audit hook: reads are limited to its work/inputs, Python installation,
`src/py`, system temporary directory, and (for commercial tasks) that engine's official docs
and installation; Windows also permits the system .NET Framework v4 directory for pythonnet.
Set `SCLAW_CODEGEN_PKPM_ROOT` / `SCLAW_CODEGEN_YJK_ROOT` (or
`bench/run.ps1 -CodegenPkpmRoot / -CodegenYjkRoot`); the default is the vendor Python's folder.
Writes are limited to work and temporary files, plus PKPM's `PkpmCycle/DirectorySet.conf`, which
the official example writes. Subprocess executables must be inside readable folders; shells and
new Python processes are refused. Denials are recorded separately in the ledger. This is not a
security sandbox: native code can bypass Python audit hooks.
Commercial codegen numeric grading also requires every reported number to occur in script stdout
before that turn's delivery. A script that prints a hand-calculated formula can still satisfy this rule.

## Web workspace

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
