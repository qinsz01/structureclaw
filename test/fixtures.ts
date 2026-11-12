// A 3 m cantilever in the X-Z plane with a 10 kN downward tip load.
// Closed form: tip uz = -P L^3 / (3 E I) = -10 * 27 / (3 * 2e8 * 1e-4) = -0.0045 m; root moment magnitude P L = 30 kN.m.
export const cantilever = {
  schema_version: '2.2.0',
  unit_system: 'SI',
  coordinate_system: { dimension: '2d', plane: 'xz', semantics: 'global-z-up', version: 1, dof_order: ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'] },
  analysis_control: { self_weight: false, p_delta: false, rigid_floor: false, rigid_offsets: false, construction_stage: false },
  nodes: [
    { id: 'a', x: 0, y: 0, z: 0, restraints: [true, true, true, true, true, true] },
    { id: 'b', x: 3, y: 0, z: 0, restraints: [false, true, false, true, false, true] },
  ],
  elements: [{ id: 'e1', type: 'beam', nodes: ['a', 'b'], material: 'M1', section: 'S1' }],
  materials: [{ id: 'M1', name: 'steel', E: 200000, G: 76923.08, nu: 0.3, rho: 7850, category: 'steel' }],
  sections: [{ id: 'S1', name: 'S1', type: 'custom', properties: { A: 0.01, Iy: 0.0001, Iz: 0.0001, J: 0.0002 } }],
  load_cases: [{ id: 'P', type: 'other', loads: [{ id: 'tip', type: 'nodal', node: 'b', fz: -10 }] }],
  load_combinations: [],
};
