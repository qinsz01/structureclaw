# Numerical report scoring

L3/L4 truth is derived separately from the reference models, never from candidate runs:

```sh
SCLAW_SCRIPT_PYTHON="$PWD/.venv/bin/python" node --import tsx bench/build-numeric-reference.ts EDITION REFS_ROOT BENCH NEW_TRUTH_DIR
node bench/grade-numeric.cjs COLLECTION EDITION REFS_ROOT BENCH NEW_GRADE_DIR [OFFICIAL_GRADING_JSON] --standards NEW_TRUTH_DIR/standards.json
```

Generate twice into different new directories and compare `standards.json` with `cmp`.
The generator runs every scenario and catalogue design through `src/engine.ts` and the
frozen Python capture wrapper. Raw archives and captures remain beside the standard.
Only native-state timestamps are omitted from the deterministic standard; response
values, physical models, settings and solver receipts are retained. The standard pins
the edition, references, judge, worker, bridge and capture wrapper by hash.

The frozen `oracleAnswer` supplies the fixed answers. Its `observe` grades reported
envelopes, signed values at governing nodes/member ends, tied governing locations,
scenario changes, catalogue decisions, feasibility, volumes and interface transfers.
Only execution-reference groups are replaced with the fixed reference groups; candidate
physics/evidence is outside this numerical score. No frozen files are changed.

`agreement` compares the official report stage when available; `agreement.verdict`
also compares the overall official pass/fail, including evidence failures. Missing
stages and differing verdicts are listed explicitly. A numerical pass can differ from
an official evidence failure without implying a tolerance disagreement.

Codegen scripts automatically record OpenSeesPy calls, arguments, returned values and
exceptions in `scripts/NNN.ops.jsonl`; the script ledger entry pins the file's hash.
Recording starts on import, makes no extra solver calls, and never appears in tool
output or prompts. StructureClaw keeps its existing `query_results` ledger unchanged.

`traceability` counts **every finite numeric JSON leaf in the submitted answer**,
including positions, times, mode numbers and computed ratios. A leaf is traced if its
signed value equals a previously returned response through that turn's delivery,
either exactly or rounded to 4–15 significant digits, after scaling by one of
`1, 10^-3, 10^3, 10^-6, 10^6`. Nonzero responses cannot explain reported zero.
Both groups use this same value-only rule; no sign reversal or general arithmetic is
allowed. StructureClaw sources are successful query values/times; codegen sources
are response accessor returns (displacements, reactions, element/section responses,
eigenvalues/vectors, modal properties and time), excluding arguments, tags and status
codes. Earlier turns count, future turns do not. The summary pools traced/counts by
variant. This measures numerical coincidence, not semantic identity or correctness;
raw OpenSees unit dimensions cannot be inferred. Derived ratios may be untraced.
Commercial engines and sessions predating capture are explicitly unmeasurable.
The recorder is instrumentation for cooperative scripts, not a security sandbox.
