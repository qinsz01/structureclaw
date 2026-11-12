# Engines

- `opensees` (default): OpenSees 3.7 through OpenSeesPy. It runs linear static analysis of 2-D and 3-D frames and trusses. Self-weight, P-Delta and similar options come from `analysis_control`. The dynamic, seismic and nonlinear analysis types exist but need their own inputs.
- `pkpm`, `yjk`: commercial engines on the Windows host. This prototype does not connect them yet; say so if a task requires them.

A run solves each requested load case or combination separately and keeps all the results under one runId. Runs are immutable, so after changing the model, run again.
