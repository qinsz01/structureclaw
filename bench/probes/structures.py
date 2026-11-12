"""The screened probe structure shared by the probe builders.

The frame was screened against all v3 models (build.py) and must stay unchanged; edit only
together with a new screening run.
"""


def rectangle(section_id, b, h):
    torsion = b * h ** 3 * (1 / 3 - 0.21 * (b / h) * (1 - b ** 4 / (12 * h ** 4)))
    return {'id': section_id, 'name': section_id, 'type': 'rectangular',
            'properties': {'A': b * h, 'Iy': b * h ** 3 / 12, 'Iz': h * b ** 3 / 12, 'J': torsion}}


FIXED, PINNED, FREE = [True] * 6, [True, True, True, True, False, True], [False, True, False, True, False, True]


def frame():
    """An irregular frame: two unequal bays, an upper storey over the left bay only, a roof
    cantilever, a pinned right column base and one first-storey brace."""
    nodes = [
        {'id': 'B0', 'x': 0, 'y': 0, 'z': 0, 'restraints': FIXED},
        {'id': 'B1', 'x': 5.4, 'y': 0, 'z': 0, 'restraints': FIXED},
        {'id': 'B2', 'x': 11.7, 'y': 0, 'z': 0, 'restraints': PINNED},
        {'id': 'L0', 'x': 0, 'y': 0, 'z': 3.6, 'restraints': FREE, 'mass': 11.2},
        {'id': 'L1', 'x': 5.4, 'y': 0, 'z': 3.6, 'restraints': FREE, 'mass': 15.8},
        {'id': 'L2', 'x': 11.7, 'y': 0, 'z': 3.6, 'restraints': FREE, 'mass': 7.4},
        {'id': 'F2L', 'x': 0, 'y': 0, 'z': 7.0, 'restraints': FREE, 'mass': 8.6},
        {'id': 'F2R', 'x': 5.4, 'y': 0, 'z': 7.0, 'restraints': FREE, 'mass': 8.6},
        {'id': 'TIP', 'x': 7.3, 'y': 0, 'z': 7.0, 'restraints': FREE, 'mass': 1.3},
    ]
    members = [('C1A', 'B0', 'L0', 'column', 'COL'), ('C1B', 'B1', 'L1', 'column', 'COL'), ('C1C', 'B2', 'L2', 'column', 'COL'),
               ('C2A', 'L0', 'F2L', 'column', 'COL'), ('C2B', 'L1', 'F2R', 'column', 'COL'),
               ('G1A', 'L0', 'L1', 'beam', 'BEAM'), ('G1B', 'L1', 'L2', 'beam', 'BEAM'), ('G2', 'F2L', 'F2R', 'beam', 'BEAM'),
               ('CANT', 'F2R', 'TIP', 'beam', 'CANT'), ('BR', 'B1', 'L2', 'brace', 'BRACE')]
    return {
        'schema_version': '2.2.0', 'unit_system': 'SI',
        'coordinate_system': {'dimension': '2d', 'plane': 'xz', 'semantics': 'global-z-up', 'version': 1,
                              'dof_order': ['ux', 'uy', 'uz', 'rx', 'ry', 'rz']},
        'analysis_control': {'self_weight': False, 'p_delta': False, 'rigid_floor': False, 'rigid_offsets': False,
                             'construction_stage': False, 'mass_source': 'nodal', 'mass_directions': ['x']},
        'nodes': nodes,
        'elements': [{'id': i, 'type': kind, 'nodes': [a, b], 'material': 'C30', 'section': s} for i, a, b, kind, s in members],
        'materials': [{'id': 'C30', 'name': 'C30', 'E': 30000, 'G': 12500, 'nu': 0.2, 'rho': 2500, 'category': 'concrete'}],
        'sections': [rectangle('COL', 0.45, 0.45), rectangle('BEAM', 0.3, 0.65), rectangle('CANT', 0.25, 0.5), rectangle('BRACE', 0.2, 0.2)],
        'load_cases': [], 'load_combinations': [],
    }
