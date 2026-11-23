"""Physical mapping accepts vendor plan-joint subdivisions without ID arithmetic."""
import copy
from pathlib import Path
import sys
import unittest

ADAPTER = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ADAPTER), str(ADAPTER.parents[2] / 'skill-shared/python')]
from member_mesh import compile_member_mesh
from structure_protocol.member_mesh import compile_load_breakpoints


def source():
    return {'stories': [{'id': 'S1', 'elevation': 0, 'height': 3},
                        {'id': 'S2', 'elevation': 3, 'height': 3}],
            'nodes': [{'id': 'lower', 'x': 2, 'y': 0, 'z': 3},
                      {'id': 'upper', 'x': 4, 'y': 2, 'z': 6},
                      {'id': 'a', 'x': 0, 'y': 0, 'z': 6},
                      {'id': 'b', 'x': 6, 'y': 0, 'z': 6}],
            'elements': [{'id': 'column', 'type': 'column', 'nodes': ['lower', 'upper']},
                         {'id': 'beam', 'type': 'beam', 'nodes': ['a', 'b']}],
            'load_cases': [{'id': 'D', 'loads': [
                {'type': 'distributed', 'element': 'beam', 'wz': -7}]}]}


class SubdivisionCompatibility(unittest.TestCase):
    def test_plan_joint_maps_each_loaded_segment_and_only_outer_releases(self):
        model = source()
        model['elements'][1]['releases'] = {'i': {'ry': True, 'rz': True},
                                           'j': {'ry': True, 'rz': True}}
        original = copy.deepcopy(model)
        compiled, receipt = compile_member_mesh(model)
        self.assertEqual(model, original)
        segments = receipt['members']['beam']
        self.assertEqual([(s['start'], s['end']) for s in segments], [(0, 2), (2, 6)])
        self.assertEqual([load['element'] for load in compiled['load_cases'][0]['loads']],
                         [s['id'] for s in segments])
        beams = [row for row in compiled['elements'] if row['type'] == 'beam']
        self.assertEqual([row['releases'] for row in beams],
                         [{'i': {'ry': True, 'rz': True}}, {'j': {'ry': True, 'rz': True}}])
        self.assertEqual(beams[0]['nodes'][1], beams[1]['nodes'][0])

    def test_unrelated_breakpoint_mesh_preserves_existing_receipt_exactly(self):
        model = source()
        model['elements'] = model['elements'][1:]
        model['nodes'] = model['nodes'][2:]
        model['load_cases'][0]['loads'][0].update(start=1, end=5)
        expected = compile_load_breakpoints(model, engine='yjk',
            beam_hinges=lambda member: [0, 0], node_fields=lambda member: {'story': 'S2'})
        self.assertEqual(compile_member_mesh(model), expected)
