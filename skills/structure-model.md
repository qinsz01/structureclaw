# StructureModelV2

Units: m, kN, kN·m, kN/m. E and G in MPa, density in kg/m^3, A in m^2, Iy, Iz and J in m^4, section shape dimensions in mm.

Axes: right-handed global X, Y, Z with Z up. A 2-D model lies in the X-Z plane, and Y is out of plane.

## Skeleton

```json
{
  "schema_version": "2.2.0",
  "unit_system": "SI",
  "coordinate_system": {"dimension": "2d", "plane": "xz", "semantics": "global-z-up", "version": 1,
                        "dof_order": ["ux", "uy", "uz", "rx", "ry", "rz"]},
  "analysis_control": {"self_weight": false, "p_delta": false, "rigid_floor": false,
                       "rigid_offsets": false, "construction_stage": false},
  "nodes": [], "elements": [], "materials": [], "sections": [],
  "load_cases": [], "load_combinations": []
}
```

For 3-D use `"dimension": "3d"` and omit `plane`. Set every `analysis_control` switch explicitly; `rigid_floor` is on unless you turn it off.

## Nodes

`{"id": "n1", "x": 0, "y": 0, "z": 3.6, "restraints": [ux, uy, uz, rx, ry, rz]}`, where `true` means fixed. A free node of a 2-D frame is `[false, true, false, true, false, true]`. Where only truss or brace members meet, rotations are inactive: restrain all three, as in `[false, true, false, true, true, true]`. For dynamic analysis, a node may carry `"mass"` in tonne; see the engines reference.

## Elements

`{"id": "b1", "type": "beam", "nodes": ["n1", "n2"], "material": "M1", "section": "S1"}`

- `type`: `beam` and `column` are frame members. `truss` and `brace` carry axial force only, and both are accepted as they are. Use the member type the inputs name; do not convert one into another. The engine may also support `shell`, `wall`, `slab`, `solid` and `link`.
- Local x runs from the first node to the second. For a 2-D member without `rotation_angle`, local y is global +Y. In-plane bending is therefore about local y: it uses `Iy`, and the in-plane shear and moment are V3 and M2.
- `rotation_angle` (degrees) rolls the section about local x. For 3-D members, follow the axis rules the task gives.
- End releases apply to beam and column bending only: `"releases": {"i": {"ry": true}, "j": {"ry": true}, "reference_frame": "element-local"}`.
- Members that cross without a shared node are not connected.

## Materials

`{"id": "M1", "name": "Q355", "E": 206000, "G": 79230.77, "nu": 0.3, "rho": 7850, "category": "steel"}`

Copy the fields the inputs give. Do not add labels they do not state, such as `grade`.

`nu` is required and must be below 0.5. If only E and G are given, use nu = E/(2G) − 1 and declare it. `category` is steel, concrete, rebar or other, and every material has one. Inputs often call it `type`, and it must be carried over. If the inputs do not name it, identify it from the stated properties (E of about 206000 MPa with rho 7850 is steel) and declare that in `assumptions`.

## Sections

`{"id": "S1", "name": "B1", "type": "rectangular", "shape": {"kind": "rectangular", "H": 600, "B": 300}, "properties": {"A": 0.18, "Iy": 0.0054, "Iz": 0.00135, "J": 0.0037}}`

- When the inputs give A, Iy, Iz and J, copy them into `properties` exactly. They are used as given.
- Shape kinds include rectangular, circular, I, H, T, L, box, pipe, hollow-circular, channel and custom. Dimensions are in mm.

## Loads

A load case is `{"id": "D", "type": "dead", "loads": [...]}`. The `type` is one of dead, live, wind, seismic, temperature, settlement, crane, snow or other.

- Nodal: `{"id": "L1", "type": "nodal", "node": "n2", "fx": 30}`, with fx, fy, fz in kN and mx, my, mz in kN·m.
- Member point: `{"id": "L2", "type": "point", "element": "b1", "position": 2.0, "fz": -50}`, where `position` is in m from the first node.
- Member line: `{"id": "L3", "type": "distributed", "element": "b1", "wz": -10, "reference_frame": "global"}`. Values are in kN/m along the member; `start` and `end` (m) are optional.

Signs follow the global axes, so gravity loads are negative z.

A combination is `{"id": "C1", "factors": {"D": 1.3, "L": 1.5}}`.

## Before solving

- Every element's nodes, material and section exist, and every load targets an existing node or element.
- Supports match the inputs exactly. Add nothing the task does not state: no self-weight, releases, masses or extra loads.
