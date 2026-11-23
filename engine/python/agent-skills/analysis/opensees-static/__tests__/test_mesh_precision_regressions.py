"""Minimal native regressions for arithmetic cut-position aliases."""
from pathlib import Path
import sys
import unittest

SKILL = Path(__file__).resolve().parents[1]
for entry in (SKILL, SKILL.parent / 'runtime', SKILL.parents[2] / 'skill-shared' / 'python'):
    sys.path.insert(0, str(entry))

from structure_protocol.structure_model_v2 import StructureModelV2
from opensees_static_analysis import OpenSeesStaticExecutor
from opensees_static_simplified_static_analysis import StaticAnalyzer


def cantilever(start, end, loads, dimension='2d'):
    return StructureModelV2.model_validate({
        'coordinate_system': {'semantics': 'global-z-up', 'version': 1,
            'dimension': dimension, 'plane': 'xz' if dimension == '2d' else None,
            'dof_order': ['ux', 'uy', 'uz', 'rx', 'ry', 'rz']},
        'nodes': [{'id': 'A', 'x': start, 'y': 0, 'z': 0, 'restraints': [True] * 6},
                  {'id': 'B', 'x': end, 'y': 0, 'z': 0}],
        'elements': [{'id': 'beam', 'type': 'beam', 'nodes': ['A', 'B'],
                      'material': 'steel', 'section': 'section'}],
        'materials': [{'id': 'steel', 'name': 'steel', 'E': 200000, 'nu': .3, 'rho': 7850}],
        'sections': [{'id': 'section', 'name': 'section', 'type': 'beam',
                      'properties': {'A': .02, 'Iy': .0001, 'Iz': .0002, 'J': .00005}}],
        'load_cases': [{'id': 'D', 'type': 'dead', 'loads': loads}],
        'analysis_control': {'self_weight': False, 'rigid_floor': False},
    })


def solve(model):
    return OpenSeesStaticExecutor(StaticAnalyzer(model)).run({'loadCaseIds': ['D']})


class CutPositionAliases(unittest.TestCase):
    def test_rounded_endpoint_load_uses_physical_end_node(self):
        # Subtraction gives 3.8400000000000007, whereas an engineer supplies 3.84.
        for dimension in ('2d', '3d'):
            with self.subTest(dimension=dimension):
                model = cantilever(6.88, 10.72, [
                    {'type': 'point', 'element': 'beam', 'position': 3.84, 'fz': -10}], dimension)
                length = 10.72 - 6.88
                result = solve(model)
                self.assertTrue(result['execution']['executed'])
                self.assertAlmostEqual(result['reactions']['A']['fz'], 10, places=9)
                expected = -10 * length**3 / (3 * 200000000 * .0001)
                self.assertAlmostEqual(result['displacements']['B']['uz'], expected, delta=1e-12)

    def test_coalesced_interior_point_loads_retain_both_actions(self):
        positions = (3.0, 3.0 + 1e-12)
        model = cantilever(0, 6, [
            {'type': 'point', 'element': 'beam', 'position': x, 'fz': -10}
            for x in positions])
        result = solve(model)
        self.assertAlmostEqual(result['reactions']['A']['fz'], 20, places=9)
        expected = sum(-10 * x*x * (18-x) / (6 * 200000000 * .0001) for x in positions)
        self.assertAlmostEqual(result['displacements']['B']['uz'], expected, delta=1e-12)


if __name__ == '__main__':
    unittest.main()
