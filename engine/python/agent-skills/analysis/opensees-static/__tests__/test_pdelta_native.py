"""Verified PDelta elastic frame path; independent starts and clear failures."""
from pathlib import Path
import sys,math,unittest
from copy import deepcopy
from unittest.mock import patch
SKILL=Path(__file__).resolve().parents[1]
for entry in (SKILL,SKILL.parent/'runtime',SKILL.parents[2]/'skill-shared'/'python'):sys.path.insert(0,str(entry))
from structure_protocol.structure_model_v2 import StructureModelV2
from opensees_static_analysis import OpenSeesStaticExecutor
from opensees_static_simplified_static_analysis import StaticAnalyzer
from opensees_shared.model import OpenSeesModelBuilder
from opensees_shared.errors import OpenSeesCapabilityError

def column(n=16,dimension='2d',enabled=True):
 return dict(schema_version='2.2.0',unit_system='SI',coordinate_system=dict(semantics='global-z-up',version=1,dimension=dimension,plane='xz'if dimension=='2d'else None,dof_order=['ux','uy','uz','rx','ry','rz']),
 nodes=[dict(id=f'N{k}',x=0.,y=0.,z=6*k/n,restraints=[True]*6 if k==0 else[False,True,False,True,False,True])for k in range(n+1)],
 elements=[dict(id=f'E{k}',type='column',nodes=[f'N{k}',f'N{k+1}'],material='M',section='S')for k in range(n)],
 materials=[dict(id='M',name='M',E=200000.,nu=.3,rho=7850.)],sections=[dict(id='S',name='S',type='custom',properties=dict(A=.01,Iy=.0001,Iz=.0001,J=.0002,Avy=.008,Avz=.008))],
 load_cases=[dict(id='P',type='other',loads=[dict(type='nodal',node=f'N{n}',fx=1.,fz=-300.)]),dict(id='H',type='other',loads=[dict(type='nodal',node=f'N{n}',fx=1.)])],load_combinations=[],analysis_control=dict(self_weight=False,p_delta=enabled,rigid_floor=False,rigid_offsets=False,construction_stage=False))
def solve(m,p=None):return OpenSeesStaticExecutor(StaticAnalyzer(StructureModelV2.model_validate(m))).run(p or{'loadCaseIds':['P']})
class PDeltaAnchors(unittest.TestCase):
 def test_column_exact_solution_and_mesh_convergence(self):
  k=math.sqrt(300/(200e6*.0001));exact=(math.tan(k*6)/k-6)/300
  for dim in ['2d','3d']:
   errors=[]
   for n in [4,8,16,32]:
    r=solve(column(n,dim));u=r['displacements'][f'N{n}']['ux'];errors.append(abs(u-exact));self.assertEqual(r['execution']['solverConfiguration']['algorithm'],'Newton');self.assertTrue(r['execution']['independentZeroState'])
   self.assertTrue(all(b<a for a,b in zip(errors,errors[1:])));self.assertLess(errors[-1]/exact,.001)
 def test_global_end_projection_retains_geometric_shear(self):
  for dimension in ['2d','3d']:
   for n in [4,16]:
    r=solve(column(n,dimension))
    for f in r['forces'].values():
     for end in ['n1','n2']:self.assertAlmostEqual(math.hypot(f[end]['V2'],f[end]['V3']),1.,delta=1e-8)
     self.assertEqual(len(f['rawGlobalComponents']),6 if dimension=='2d'else 12)
 def test_force_norm_threshold_is_invariant_under_mesh_refinement(self):
  values=[]
  for n in [4,16]:
   c=solve(column(n))['execution']['solverConfiguration'];values.append(c['tolerance']);self.assertEqual(c['forceScaleKN'],301.);self.assertEqual(c['referenceLengthM'],1.)
  self.assertEqual(values[0],values[1]);self.assertAlmostEqual(values[0],302e-6)
 def test_each_batch_starts_at_zero_and_does_not_superpose(self):
  m=column(8);r=solve(m,{'batchCases':[{'id':'P','loadCaseIds':['P']},{'id':'H','loadCaseIds':['H']},{'id':'P-again','loadCaseIds':['P']}]});self.assertEqual(r['caseResults']['P'],r['caseResults']['P-again']);h=solve(m,{'loadCaseIds':['H']});self.assertEqual(r['caseResults']['H'],h);self.assertGreater(r['caseResults']['P']['displacements']['N8']['ux'],h['displacements']['N8']['ux']*1.2)
 def test_linear_default_and_false_are_equal_responses(self):
  m=column(4,enabled=False);a=solve(m);del m['analysis_control']['p_delta'];b=solve(m);self.assertEqual(a['displacements'],b['displacements']);self.assertEqual(a['forces'],b['forces']);self.assertEqual(a['execution']['solverConfiguration']['algorithm'],'Linear')
 def test_unsupported_timoshenko_and_releases_rejected(self):
  m=column();m['elements'][0]['type']='timoshenko-beam'
  with self.assertRaises(OpenSeesCapabilityError):solve(m)
  m=column();m['elements'][0]['releases']={'i':{'ry':True}}
  with self.assertRaises(OpenSeesCapabilityError):solve(m)
 def test_dynamic_pdelta_rejected(self):
  import openseespy.opensees as ops
  with self.assertRaises(OpenSeesCapabilityError):OpenSeesModelBuilder(StructureModelV2.model_validate(column())).build(ops,mass=True)
 def test_failure_raises_without_partial_response_and_cleans_state(self):
  import openseespy.opensees as ops
  with patch.object(ops,'analyze',return_value=-3):
   with self.assertRaisesRegex(RuntimeError,'failed with code -3'):solve(column())
  self.assertEqual(ops.getNodeTags(),[]);self.assertEqual(solve(column())['status'],'success')
if __name__=='__main__':unittest.main()
