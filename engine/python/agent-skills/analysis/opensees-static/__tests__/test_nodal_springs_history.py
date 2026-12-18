"""Native ground spring and independently sampled nodal load contracts."""
from pathlib import Path
import sys
from unittest.mock import patch

import openseespy.opensees as ops
import pytest
from pydantic import ValidationError

sys.path.insert(0, str(Path(__file__).parent))
from test_pdelta_native import column, solve, StructureModelV2
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'opensees-dynamic'))
from opensees_dynamic_analysis import OpenSeesDynamicExecutor
from opensees_shared.tags import OpenSeesTagMapper
from opensees_shared.errors import OpenSeesInputError


def example():
    m = column(1, enabled=False)
    m['nodes'][1].update(mass=2., restraints=[False, True, True, True, True, True])
    m['analysis_control'].update(mass_source='nodal', mass_directions=['x'])
    m['nodal_springs'] = [dict(id='K', node='N1', stiffness=300., dof='ux')]
    m['load_cases'][0]['loads'][0]['fx'] = -1.
    return m


def executor(m, **params):
    return OpenSeesDynamicExecutor(OpenSeesTagMapper(StructureModelV2.model_validate(m)), params)


def record(**changes):
    return dict(dict(node='N1', dof='ux', times=[0., .3], values=[0., 3.]), **changes)


def test_contact_and_selection_restart():
    m = example()
    m['nodal_springs'][0]['compression'] = -1
    cases = [dict(id=key, loadCaseIds=[key[0]]) for key in ('P', 'H', 'P2')]
    out = solve(m, {'batchCases': cases})['caseResults']
    assert out['P'] == out['P2']
    assert out['H']['springs']['K']['status'] == 'open'
    assert out['H']['springs']['K']['force'] == 0
    assert out['H']['execution']['springIterations'] == 2
    assert out['P']['springs']['K']['force'] == pytest.approx(300 / (300 + 12 * 20000 / 216))
    assert out['P']['springs']['K']['status'] == 'active'
    assert out['P']['execution']['artifacts']['solverResponseKeys'][-1] == 'springs'


def test_open_contact_mechanism_and_iteration_cycle():
    m = example()
    m['nodal_springs'][0]['compression'] = -1
    m['nodes'][0]['restraints'][0] = False
    with pytest.raises(RuntimeError, match='stability'):
        solve(m, {'loadCaseIds': ['H']})
    assert not ops.getNodeTags()
    with patch.object(ops, 'nodeDisp', side_effect=[[1., 0., 0.], [-1., 0., 0.]]):
        with pytest.raises(RuntimeError, match='converge'):
            solve(dict(example(), nodal_springs=m['nodal_springs']))
    assert not ops.getNodeTags()


@pytest.mark.parametrize('change', [dict(stiffness=-1), dict(stiffness=float('nan')),
                                    dict(compression=0), dict(node='missing'), dict(dof='uy')])
def test_invalid_spring(change):
    m = example()
    m['nodal_springs'][0].update(change)
    with pytest.raises((ValidationError, OpenSeesInputError)):
        solve(m)


def test_no_contact_in_dynamics():
    m = example()
    m['nodal_springs'][0]['compression'] = 1
    with pytest.raises(OpenSeesInputError, match='linear springs'):
        executor(m).modal_analysis(1, ops)
    with pytest.raises(OpenSeesInputError, match='linear springs'):
        executor(m, nodalForces=[record()]).time_history_analysis(.1, .3, 0, [], ops)


@pytest.mark.parametrize('change', [dict(times=[0., 0.]), dict(values=[0., float('nan')]),
                                    dict(node='unknown'), dict(dof='uy'), dict(dof='uz'),
                                    dict(values=[0., 1., 2.]), dict(times=[0., -1.])])
def test_invalid_history(change):
    with pytest.raises(OpenSeesInputError):
        executor(example(), nodalForces=[record(**change)]).time_history_analysis(.1, .3, 0, [], ops)


def test_independent_paths_include_endpoint_then_zero():
    m = example()
    exe = executor(m, nodalForces=[record(), record(times=[0., .15, .2], values=[0., -3., 0.])])
    with pytest.raises(OpenSeesInputError, match='ground motion'):
        exe.time_history_analysis(.1, .4, 0, [0., 1.], ops)
    result = exe.time_history_analysis(.1, .4, .02, [], ops)
    assert 'groundMotion' not in result
    assert result['responseDefinition']['acceleration'] == 'absolute-fixed-ground'
    k = 300 + 12 * 20000 / 216
    c = .04 * (2 * k)**.5
    for row, force in zip(result['timeHistory'], [-1, 2, 3, 0], strict=True):
        u, v, a = [row[key]['N1']['ux'] for key in ('nodes', 'velocities', 'accelerations')]
        assert 2*a + c*v + k*u == pytest.approx(force, abs=1e-10)


@pytest.mark.parametrize('dimension', ['2d', '3d'])
def test_rotation_sign_and_moment_history(dimension):
    m = column(1, dimension, enabled=False)
    m['nodes'][1].update(mass=2., restraints=[False, True, True, True, False, True])
    m['nodal_springs'] = [dict(id='R', node='N1', stiffness=1000., dof='ry', compression=1)]
    m['load_cases'][0]['loads'] = [dict(type='nodal', node='N1', my=2.)]
    spring = solve(m)['springs']['R']
    assert spring['status'] == 'active'
    assert spring['force'] == pytest.approx(-2000 / (1000 + 20000 / 6))
    del m['nodal_springs'][0]['compression']
    m['analysis_control'].update(mass_source='nodal', mass_directions=['x'])
    r = executor(m, nodalForces=[record(dof='ry')]).time_history_analysis(.1, .3, 0, [], ops)
    assert len(r['timeHistory']) == 3
    for i, row in enumerate(r['timeHistory'], 1):
        u = row['nodes']['N1']
        # Positive global Ry bends a vertical cantilever towards positive X.
        assert (4*20000/6 + 1000)*u['ry'] - 6*20000/36*u['ux'] == pytest.approx(i)


@pytest.mark.parametrize('change,kind', [(dict(node='unknown'), 'value_error'),
                                         (dict(stiffness=float('nan')), 'finite_number')])
def test_worker_validation_response_is_json(change, kind):
    import json
    import subprocess

    m = example()
    m['nodal_springs'][0].update(change)
    request = dict(action='analyze', input=dict(type='static', model=m, parameters={'loadCaseIds': ['P']}))
    worker = Path(__file__).resolve().parents[2] / 'runtime/worker.py'
    process = subprocess.run([sys.executable, str(worker)], input=json.dumps(request), capture_output=True,
                             text=True, timeout=20)
    assert process.returncode == 1
    error = json.loads(process.stdout)
    json.dumps(error, allow_nan=False)
    assert error['errorCode'] == 'VALIDATION_ERROR'
    assert error['detail'][0]['type'] == kind
