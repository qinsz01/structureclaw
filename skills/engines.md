# Engines

- `opensees` (default): OpenSees 3.7 through OpenSeesPy. It runs linear static analysis of 2-D and 3-D frames and trusses, and modal and time-history analysis (`type: "dynamic"`). Self-weight, P-Delta and similar options come from `analysis_control`.
- `pkpm`, `yjk`: commercial engines, available when StructureClaw runs on the Windows host with PKPM or YJK installed. They solve every needed load case in one native job; a task that names them must use them.

YJK preprocessing connects and subdivides beams at axial grid nodes (including inclined-column plan joints) and planar beam intersections; verified collinear subdivisions at grid nodes retain the original member IDs and positions in results.

A run solves each requested load case or combination separately and keeps all the results under one runId. Runs are immutable, so after changing the model, run again.

## Dynamic analysis

Call `run_analysis` with `type: "dynamic"`, a `method` and `settings`. Masses come from the model: nodal `mass` (tonne) with `massSource: "nodal"`, or material density with `"member-density"`. Use the mass source and mass directions the task states, and set them in the model's `analysis_control` (`mass_source`, `mass_directions`) as well.

- Modal: `method: "modal"`, settings `numModes`, `direction` ("x", "y" or "z"), `massSource`, `massDirections`.
- Time history: `method: "time_history"`, settings `timeStep` (s), `duration` (s), `dampingRatio`, `direction`, `groundMotionUnit` ("m/s2" or "g"), `massSource`, `massDirections`, and the monitor IDs the task names (`monitorNodeIds`, `monitorElementIds`, `monitorSupportNodeIds`).
  - The ground acceleration record: pass `groundMotionFile` with the attached file's name. Add `groundMotionColumn` (header name or 0-based index) unless the record is the last column. Values are read in row order.
  - Sample zero is at t = 0, and output starts at `timeStep`. Damping is Rayleigh.

A dynamic run has one selection, `analysis:default`.
