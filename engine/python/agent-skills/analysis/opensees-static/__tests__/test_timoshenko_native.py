"""Native finite-shear anchors; old elasticBeamColumn path is untouched."""
from pathlib import Path
import sys
import unittest
from copy import deepcopy
import math

SKILL = Path(__file__).resolve().parents[1]
for entry in (SKILL, SKILL.parent / 'runtime', SKILL.parents[2] / 'skill-shared' / 'python'):
    sys.path.insert(0, str(entry))
from structure_protocol.structure_model_v2 import StructureModelV2
from opensees_static_analysis import OpenSeesStaticExecutor
from opensees_static_simplified_static_analysis import StaticAnalyzer
from opensees_shared.model import OpenSeesModelBuilder


def model(dimension='2d', rotation=0, support='cantilever', load='nodal'):
    nodes = [dict(id='A', x=0., y=0., z=0., restraints=[True]*6),
             dict(id='B', x=3., y=0., z=0.), dict(id='C', x=6., y=0., z=0.)]
    if support == 'simple':
        nodes[0]['restraints'] = [True, True, True, True, False, False]
        nodes[2]['restraints'] = [False, True, True, True, False, False]
    elif support == 'fixed':
        nodes[2]['restraints'] = [True]*6
    return dict(schema_version='2.2.0', unit_system='SI',
        coordinate_system=dict(semantics='global-z-up', version=1, dimension=dimension,
            plane='xz' if dimension == '2d' else None,
            dof_order=['ux','uy','uz','rx','ry','rz']), nodes=nodes,
        elements=[dict(id=f'E{i}', type='timoshenko-beam', nodes=[a,b], material='M', section='S',rotation_angle=rotation)
                  for i,(a,b) in enumerate([('A','B'),('B','C')],1)],
        materials=[dict(id='M',name='M',E=30000.,nu=.2,rho=2500.)],
        sections=[dict(id='S',name='S',type='custom',properties=dict(A=.4,Iy=.012,Iz=.007,J=.003,Avy=.20,Avz=.15))],
        load_cases=[dict(id='P',type='other',loads=([dict(type='nodal',node='C' if support=='cantilever'else'B',fz=-10.)] if load=='nodal' else
            [dict(type='distributed',element=f'E{i}',wz=-10.,reference_frame='global')for i in [1,2]]))],
        analysis_control=dict(self_weight=False,rigid_floor=False,p_delta=False,rigid_offsets=False,construction_stage=False))


def solve(m):
    return OpenSeesStaticExecutor(StaticAnalyzer(StructureModelV2.model_validate(m))).run({'loadCaseIds':['P']})


class FiniteShearAnchors(unittest.TestCase):
    def test_cantilever_bending_shear_both_section_orientations(self):
        for dimension in ['2d','3d']:
            for rotation in [0,90]:
                with self.subTest(dimension=dimension,rotation=rotation):
                    r=solve(model(dimension,rotation));I=.007 if rotation else .012;Av=.20 if rotation else .15
                    expected=-10.*(6.**3/(3*30e6*I)+6./(12.5e6*Av))
                    self.assertAlmostEqual(r['displacements']['C']['uz'],expected,delta=1e-11)
                    self.assertAlmostEqual(r['reactions']['A']['fz'],10.,delta=1e-8)
                    self.assertAlmostEqual(abs(r['forces']['E1']['n1']['M2'if not rotation else'M3']),60.,delta=1e-8)

    def test_simple_midpoint_load(self):
        for dimension in ['2d','3d']:
            r=solve(model(dimension,support='simple'))
            expected=-10.*(6.**3/(48*30e6*.012)+6./(4*12.5e6*.15))
            self.assertAlmostEqual(r['displacements']['B']['uz'],expected,delta=1e-11)
            self.assertAlmostEqual(r['reactions']['A']['fz'],5.,delta=1e-8)

    def test_fixed_coupling_beam_midpoint_load(self):
        for dimension in ['2d','3d']:
            r=solve(model(dimension,support='fixed'))
            expected=-10.*(6.**3/(192*30e6*.012)+6./(4*12.5e6*.15))
            self.assertAlmostEqual(r['displacements']['B']['uz'],expected,delta=1e-11)
            self.assertAlmostEqual(abs(r['forces']['E1']['n1']['M2']),7.5,delta=1e-8)

    def test_uniform_cantilever(self):
        for dimension in ['2d','3d']:
            r=solve(model(dimension,load='uniform'))
            expected=-10.*(6.**4/(8*30e6*.012)+6.**2/(2*12.5e6*.15))
            self.assertAlmostEqual(r['displacements']['C']['uz'],expected,delta=1e-11)

    def test_missing_nonpositive_shear_rejected(self):
        for key in ['Avy','Avz']:
            for value in [None,0.,-1.,float('inf'),True]:
                with self.subTest(key=key,value=value):
                    m=model();props=m['sections'][0]['properties']
                    if value is None:del props[key]
                    else:props[key]=value
                    with self.assertRaises((ValueError,RuntimeError)):
                        mm=StructureModelV2.model_validate(m)
                        builder=OpenSeesModelBuilder(mm)
                        import openseespy.opensees as ops
                        builder.build(ops)

    def test_release_rejected_without_silent_change(self):
        m=model();m['elements'][0]['releases']={'i':{'ry':True}}
        with self.assertRaises(ValueError):solve(m)


if __name__=='__main__':unittest.main()
