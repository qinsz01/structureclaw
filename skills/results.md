# Results

`query_results` reads values from a run. Displacements are in m, rotations in rad, forces in kN and moments in kN·m. Pass `unit` to convert, for example to mm or N.

## Node values (global axes)

- `ux uy uz rx ry rz`: displacements and rotations.
- `Fx Fy Fz Mx My Mz`: support reactions, available at restrained nodes only.

## Member values (signed section forces, local axes)

- `N` (tension positive), `V2`, `V3`, `T`, `M2`, `M3`, read at `positionM` metres from the first node.
- `side` picks the side of the cut. Use `"right"` at the start of a member (positionM 0) and `"left"` at its end (positionM = length). The two sides differ at an interior point load.
- These are section forces, not element end-resisting actions, so they need no further sign conversion.
- In a 2-D X-Z model with default axes, the in-plane shear is V3 and the in-plane moment is M2.

## Selections

Each load case or combination solved is a selection: `{"kind": "case" | "combination", "id": ...}`. Pass it with each item when the run has more than one.

## Dynamic results

Query them with `path` (a list of keys into the result data; `"*"` expands an array) and, for a peak, `operation: "max_abs"`. A peak keeps its sign, and a peak over `["timeHistory", "*", ...]` also returns the time at which it occurs.

- Modal: `modes[i]` holds `modeNumber`, `period` (s), `frequency` (Hz), `omega` (rad/s), `participationFactor`, `effectiveMass` (tonne), `massParticipationRatio`, and `modeShape[node]` = [ux, uy, uz, rx, ry, rz]. `totalMass` (tonne) is the assembled mass.
  - Examples: `["modes", 0, "period"]`, and `["modes", 1, "modeShape", "N3", 0]` for mode 2's ux at N3.
- Time history: `timeHistory[k]` holds `time` (s), `nodes[node][ux…rz]` (displacements relative to the moving base, m/rad), `velocities`, `accelerations`, `forces[element].n1/n2` (end actions) and `reactions[node]` (fx…mz).
  - Example: `["timeHistory", "*", "nodes", "N3", "ux"]` with `max_abs` gives the signed peak displacement and its time.

When a task requests quantities by path, query exactly those paths.

## Reporting

Report each value exactly as returned, with its unit. For an extreme or derived value, query the operands and say how you obtained it. An extreme by magnitude (such as the largest absolute axial force) is reported as the governing operand's signed value, together with that operand's ID and selection. A time-history peak is reported with its time.

Follow the delivery format the task gives. Formats used by these tasks:
- `massTotal`: total mass in tonne.
- Mode shapes: `modeShapes: [{"modeNumber": 1, "values": {"NODE": value}}]`.
- Clarifications: `[{"field", "question"}]`, where `field` is a JSON pointer to the unclear public input or output, such as `/requestedOutputs/maximumAxialForce/scope`, or `parameters:FIELD` for an analysis setting.
