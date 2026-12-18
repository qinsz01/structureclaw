from __future__ import annotations

from opensees_shared.errors import OpenSeesInputError, OpenSeesMissingInputError, OpenSeesCapabilityError

from typing import Any, Dict

from opensees_shared.mesh import MemberMesh
from opensees_shared.model import OpenSeesModelBuilder, FRAME_ELEMENT_TYPES
from opensees_shared.response import member_end_actions
from opensees_shared.evidence import attach_execution_artifacts
from structure_protocol.self_weight import resolve_self_weight


class OpenSeesStaticExecutor:
    """Real OpenSees for pure axial, pure frame and mixed line structures."""

    def __init__(self, analyzer):
        self.analyzer = analyzer

    def run(self, parameters: Dict[str, Any]) -> Dict[str, Any]:
        if parameters.get('batchCases'):
            return self.analyzer._run_batch_cases(parameters, self.run)
        import openseespy.opensees as ops

        model = self.analyzer.model
        if parameters.get('combinationIds'):
            ids = parameters['combinationIds']
            if len(ids) != 1:
                raise OpenSeesInputError('Select exactly one combination per static run, or use batchCases')
            parameters = dict(parameters, loadCombinationId=ids[0])
        selected = parameters.get('loadCaseIds') or parameters.get('load_case_ids')
        combination = parameters.get('loadCombinationId') or parameters.get('load_combination_id') or parameters.get('combinationId')
        if selected and combination:
            raise OpenSeesInputError('A run must select either load cases or one combination, not both')
        if not selected and not combination and not parameters.get('loadCases') and len(model.load_cases) > 1:
            raise OpenSeesMissingInputError('Multiple model load cases require an explicit loadCaseIds or loadCombinationId selection')
        loads = self.analyzer._collect_nodal_loads(parameters)
        physical = OpenSeesModelBuilder(model)
        controls = physical._control_evidence()
        gravity = resolve_self_weight(model.model_dump(exclude_unset=True))
        controls['self_weight'].update(gravity)
        if gravity['enabled']:
            case_id = gravity['loadCaseId']
            if combination:
                combo = next(c for c in model.load_combinations if c.id == combination)
                weight_factor = float(combo.factors.get(case_id, 0.0))
            else:
                weight_factor = 1.0 if case_id in (selected or [lc.id for lc in model.load_cases]) else 0.0
            controls['self_weight'].update(factor=weight_factor)
            for e in model.elements:
                mass_per_m = physical._material_properties(physical.materials[e.material])[2] * physical._section_property(physical.sections[e.section], 'A') / 1000
                vector = [weight_factor * mass_per_m * acceleration for acceleration in gravity['vectorMps2']]
                if e.type in FRAME_ELEMENT_TYPES:
                    loads.append({'type': 'distributed', 'element': e.id, 'reference_frame': 'global',
                                  **dict(zip(('wx', 'wy', 'wz'), vector)), 'source': 'explicit-self-weight'})
                else:
                    for node in e.nodes:
                        loads.append({'type': 'nodal', 'node': node, 'reference_frame': 'global',
                                      **dict(zip(('fx', 'fy', 'fz'), [v * physical._element_length(e)/2 for v in vector])),
                                      'source': 'explicit-self-weight', 'distribution': 'consistent-truss-nodal-gravity'})
        mesh = MemberMesh(model, loads)
        builder = mesh.builder
        try:
            # Every active-set trial rebuilds the domain, including prescribed
            # movements and load factors. Never carry a previous selection.
            springs = model.nodal_springs
            active = frozenset(s.id for s in springs if s.compression is not None)
            tried = set()
            system = 'BandSPD' if springs else 'BandGeneral'
            while True:
                if active in tried or len(tried) >= 80:
                    raise RuntimeError('Spring contact did not converge / 弹簧接触迭代未收敛')
                tried.add(active)
                applied_controls = builder.build(ops, active_springs=active)
                applied_controls['self_weight'] = controls['self_weight']
                controls = applied_controls
                mesh.apply(ops)
                ops.system(system)
                ops.numberer('RCM')
                ops.constraints('Transformation')
                if controls['p_delta']['value']:
                    # OpenSees residuals mix kN and kN.m; use a 1m reference
                    # length. The load norm bound preserves scale under refinement.
                    force_scale = 0.0
                    for load in mesh.loads:
                        if load['type'] in {'nodal', 'point'}:
                            force_scale += sum(abs(v) for v in mesh.global_point(load))
                        elif load['type'] == 'distributed':
                            ordinates = load.get('points') or [load]
                            intensity = sum(max(abs(float(row.get(k, 0))) for row in ordinates)
                                            for k in ('wx', 'wy', 'wz'))
                            force_scale += intensity * (load['end'] - load['start'])
                    force_tolerance = 1e-6 + 1e-6 * force_scale
                    ops.test('NormDispAndUnbalance', 1e-10, force_tolerance, 80, 0)
                    ops.integrator('LoadControl', 0.05)
                    ops.algorithm('Newton')
                    ops.analysis('Static')
                    code = int(ops.analyze(20))
                else:
                    ops.integrator('LoadControl', 1.0)
                    ops.algorithm('Linear')
                    ops.analysis('Static')
                    code = int(ops.analyze(1))
                if code != 0:
                    raise RuntimeError(f'OpenSees static analysis failed with code {code}; check stability and restraints')
                if not springs:
                    break
                response = {}
                for spring in springs:
                    tag = builder._ops_node_tag(spring.node)
                    u = builder.nodal_response(spring.node, ops.nodeDisp(tag))[spring.dof]
                    engaged = spring.compression is None or spring.compression * u > 0
                    response[spring.id] = {
                        'deformation': u, 'force': -spring.stiffness * u if engaged else 0.0,
                        'status': 'active' if engaged else 'open'}
                updated = frozenset(s.id for s in springs if s.compression is not None
                                    and response[s.id]['status'] == 'active')
                if updated == active:
                    break
                active = updated
            ops.reactions()
            # A near-singular stiffness can solve without an error code; an unstable structure then leaves free DOFs unbalanced.
            held = {t: set(ops.getFixedDOFs(t)) for t in ops.getFixedNodes()}
            for t in ops.getConstrainedNodes():
                held.setdefault(t, set()).update(ops.getConstrainedDOFs(t))
            for t in ops.getRetainedNodes():
                held.setdefault(t, set()).update(ops.getRetainedDOFs(t))
            unbalanced, scale = 0.0, 0.0
            for t in ops.getNodeTags():
                for dof, value in enumerate(ops.nodeReaction(t), 1):
                    if dof in held.get(t, ()):
                        scale = max(scale, abs(value))
                    else:
                        unbalanced = max(unbalanced, abs(value))
                scale = max([scale, *map(abs, ops.nodeUnbalance(t))])
            if unbalanced > max(1e-9, 1e-3*scale):
                raise RuntimeError(f'OpenSees static analysis left a free DOF unbalanced by {unbalanced:.3g}; check stability and restraints')
            all_displacements, all_reactions = {}, {}
            for node in mesh.model.nodes:
                tag = builder._ops_node_tag(node.id)
                all_displacements[node.id] = builder.nodal_response(node.id, ops.nodeDisp(tag))
                all_reactions[node.id] = dict(zip(('fx', 'fy', 'fz', 'mx', 'my', 'mz'), builder.global_vector(ops.nodeReaction(tag))))
            segments = {}
            for element in mesh.model.elements:
                segments[element.id] = member_end_actions(builder, ops, element)
            forces = {}
            for member, records in mesh.mapping.items():
                first, last = segments[records[0]['id']], segments[records[-1]['id']]
                forces[member] = dict(first, n2=last['n2'], solverSegmentIds=[r['id'] for r in records])
            displacements = {n.id: all_displacements[n.id] for n in model.nodes}
            imposed_nodes = {load['node'] for load in loads if load['type'] == 'displacement'}
            reactions = {n.id: all_reactions[n.id] for n in model.nodes if any(n.restraints or []) or n.id in imposed_nodes}
            result = {
                'status': 'success', 'analysisMode': f'opensees_{builder.dimension}_' + ('frame' if builder.has_frame_elements else 'truss'),
                'plane': 'xz' if builder.dimension == '2d' else None,
                'responseCoordinateConvention': 'global-xyz',
                'displacements': displacements, 'forces': forces, 'reactions': reactions,
                'nodalResponseAvailability': builder.nodal_response_availability,
                'envelope': self.analyzer._build_envelope(displacements, forces, reactions),
                'summary': self.analyzer._generate_summary(displacements, forces),
                'solverMesh': mesh.evidence(), 'effectiveLoads': mesh.loads,
                'segmentResults': {'displacements': all_displacements, 'forces': segments},
                'execution': {'solver': 'OpenSees', 'solverVersion': ops.version(), 'executed': True,
                              'analysisReturnCode': code, 'constitutiveModel': 'linear-elastic',
                              'solverConfiguration': {'system':system,'numberer':'RCM','constraints':'Transformation',
                                  'integrator':'LoadControl','algorithm':'Linear','analysis':'Static'},
                              'effectiveSettings': controls, 'loadCaseIds': list(selected or []),
                              'loadCombinationId': combination},
                'meta': {'responseCoordinateConvention': 'global-xyz', 'forceConvention': 'element-end-resisting-actions',
                         'memberPositionUnit': 'm', 'selfWeight': controls['self_weight']},
            }
            if springs:
                result['springs'] = response
                result['execution'].update(independentZeroState=True, springIterations=len(tried))
                if any(s.compression is not None for s in springs):
                    result['execution']['constitutiveModel'] = 'linear-members-unilateral-springs'
            if controls['p_delta']['value']:
                result['execution']['solverConfiguration'].update(
                    algorithm='Newton', loadIncrement=0.05, loadSteps=20,
                    convergenceTest='NormDispAndUnbalance', displacementTolerance=1e-10,
                    tolerance=force_tolerance, forceScaleKN=force_scale,
                    referenceLengthM=1.0, maximumIterations=80)
                result['execution']['geometricTransformation'] = 'PDelta'
                result['execution']['independentZeroState'] = True
                result['execution']['trussGeometricStiffness'] = False
            return attach_execution_artifacts(self.analyzer._attach_floor_load_transfer(result), model, parameters)
        finally:
            ops.wipe()
