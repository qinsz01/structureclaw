# Conventions

- Where only truss or brace members meet, rotations are inactive: restrain all three, as in `[false, true, false, true, true, true]`.
- Use the member type the inputs name; do not convert one into another.
- For 3-D members, follow the axis rules the task gives.
- Copy the material fields the inputs give. Do not add labels they do not state, such as `grade`.
- If only E and G are given, use nu = E/(2G) − 1 and declare it.
- If the inputs do not name a material's category, identify it from the stated properties (E of about 206000 MPa with rho 7850 is steel) and declare that in `assumptions`.
- When the inputs give A, Iy, Iz and J, copy them into `properties` exactly.
- Supports match the inputs exactly. Add nothing the task does not state: no self-weight, releases, masses or extra loads.
