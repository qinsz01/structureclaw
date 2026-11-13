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
