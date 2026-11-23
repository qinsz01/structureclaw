"""Native beam responses must not depend on near-coincident load-only knots."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_mesh_precision_regressions import cantilever, solve


def load(points):
    return {'type': 'distributed', 'element': 'beam', 'distribution': 'piecewise_linear',
            'reference_frame': 'global',
            'points': [{'position': x, 'wz': value} for x, value in points]}


def exact_cantilever_tip(points, length):
    # Integrate q(x) times the unit tip-force influence function analytically.
    # This polynomial antiderivative is independent of native quadrature/meshing.
    total = length * 0
    for (a, qa), (b, qb) in zip(points, points[1:]):
        a, b = a * length, b * length
        slope = (qb - qa) / (b - a)
        intercept = qa - slope * a
        def primitive(x):
            return (slope * (3 * length * x**4 / 4 - x**5 / 5)
                    + intercept * (length * x**3 - x**4 / 4))
        total += primitive(b) - primitive(a)
    return total / 120000


class NearLoadKnots(unittest.TestCase):
    def test_close_redundant_knots_preserve_uniform_closed_form(self):
        length = 6.0
        first = [(0, -.25), (.5, -.25), (1, -.25)]
        second = [(0, -.75), (.5 + 1e-8 / length, -.75), (1, -.75)]
        for dimension in ('2d', '3d'):
            with self.subTest(dimension=dimension):
                model = cantilever(0, length, [load(first), load(second)], dimension)
                before = model.model_dump()
                result = solve(model)
                self.assertEqual(model.model_dump(), before)
                self.assertAlmostEqual(result['displacements']['B']['uz'],
                                       -length**4 / (8 * 200000000 * .0001), delta=1e-11)
                self.assertAlmostEqual(result['reactions']['A']['fz'], length, delta=1e-9)

    def test_sharp_load_transition_is_integrated_without_tiny_stiffness_elements(self):
        length = 6.0
        points = [(0, 0), (.3, -1), (.7 - 1e-8 / length, -1),
                  (.7, -1), (.7 + 1e-8 / length, -1.5), (1, 0)]
        # Use Decimal only for the independent antiderivative, since the narrow
        # interval otherwise subtracts large nearly equal slope terms.
        from decimal import Decimal, localcontext
        with localcontext() as context:
            context.prec = 60
            expected = float(exact_cantilever_tip(
                [(Decimal(str(x)), Decimal(str(q))) for x, q in points], Decimal('6')))
        for dimension in ('2d', '3d'):
            with self.subTest(dimension=dimension):
                result = solve(cantilever(0, length, [load(points)], dimension))
                self.assertAlmostEqual(result['displacements']['B']['uz'], expected, delta=1e-11)
                segments = result['solverMesh']['physicalElements']['beam']
                self.assertGreater(min(row['end'] - row['start'] for row in segments), length * 1e-4)


if __name__ == '__main__':
    unittest.main()
