# Scripting

`run_python` runs a Python 3 script; numpy is available. Use it for bulk or repetitive work:
- building a large model from tables or drawings;
- turning area loads into member loads;
- running many analyses or searching over designs;
- finding governing values over a whole structure.

For one model and a few values, the plain tools are simpler.

The script imports `sclaw`. Its calls go to the same tools, so everything a script does is versioned, captured and logged.

| Call | Does |
|---|---|
| `sclaw.read_json(name)`, `sclaw.read_text(name)`, `sclaw.input_path(name)` | Read an attachment, named like `t1/loads.json` or just the file name |
| `sclaw.model(version=None)` | The current model, or a saved version, as a dict |
| `sclaw.write_model(model=..., patch=..., assumptions=..., note=...)` | Same as the write_model tool; returns its report |
| `sclaw.run_analysis(engine=..., type=..., loadCases=..., combinations=..., method=..., settings=...)` | Same as the run_analysis tool; returns `{"runId", "selections", ...}` |
| `sclaw.results(run_id)` | The run's full results: `{"combination:SLS": {"success": True, "data": {...}}, ...}` |
| `sclaw.query(run_id, items)` | Same items as query_results; returns the values and logs them as evidence |

A static selection's `data` holds:
- `displacements[node]`: ux…rz, in m and rad.
- `reactions[node]`: fx…mz, in kN and kN·m.
- `memberResponses`: a list of `{"id", "length", "samples": [{"x", "side", "N", "V2", "V3", "T", "M2", "M3"}]}`. A member's end sections are the samples at x = 0 (side "right") and at x = length (side "left").

## Rules

- Print what you need to see. Output beyond about 10,000 characters is cut.
- Every number you report must be traceable. After finding a governing value in raw results, call `sclaw.query` for that location so it is logged, and report the queried value with its location.
- Arithmetic on queried values in a script is fine, for example sums, ratios, sqrt(ux² + uy²) and relative changes. Keep at least 8 significant digits.
- Scripts run in the session's work folder with a time limit (600 s by default). Do not use the network.

## Example: largest vertical displacement over all nodes and combinations

```python
import sclaw
run = sclaw.run_analysis(combinations=["C1", "C2", "C3"])
best = None
for key, result in sclaw.results(run["runId"]).items():
    for node, d in result["data"]["displacements"].items():
        if best is None or abs(d["uz"]) > abs(best[2]):
            best = (key.split(":", 1)[1], node, d["uz"])
combination, node, _ = best
[value] = sclaw.query(run["runId"], [{"id": "uz-max", "selection": {"kind": "combination", "id": combination},
                                      "location": {"kind": "node", "id": node}, "component": "uz"}])
print(combination, node, value)
```
