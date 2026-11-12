"""Builds the non-benchmark dynamic probes (modal and time history) used to develop StructureClaw.

The probes (V3-STD-861 modal, V3-STD-862 time history; the evidence tools only accept V3-style IDs)
follow the benchmark's public task layout (public/t1, private/t1.json, an edition
manifest and a reference map), so bench/run.sh, bench/collect.ts and bench/grade.cjs run them
unchanged. Reference values come from the benchmark's independent planar solver
(scripts/pilot30/independent.py); OpenSees is not used.

Before anything is written, each probe model is screened against every v3 model with the rule
used for the P4 development pool: the frozen topology fingerprint, and coordinate geometry with
an edge Jaccard of at least 0.9. Any match aborts the build. Only counts are reported.

Usage: python bench/probes/build.py <bench-repo> <new-output-dir>
"""
import csv
import hashlib
import importlib.util
import io
import json
import math
import sys
from copy import deepcopy
from pathlib import Path

bench, out = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
sys.path.insert(0, str(bench / 'scripts/pilot30'))
from independent import modes, transient  # noqa: E402

spec = importlib.util.spec_from_file_location('v2_models', bench / 'scripts/research300_v2/models.py')
v2_models = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v2_models)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def table(headers, rows):
    text = io.StringIO(newline='')
    writer = csv.writer(text, lineterminator='\n')
    writer.writerow(headers)
    writer.writerows(rows)
    return text.getvalue()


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


def record():
    """Ground acceleration in m/s2 at 0.02 s: a 1.6 Hz sine under a half-sine envelope over 1.5 s."""
    samples = []
    for i in range(101):
        t = 0.02 * i
        samples.append(round(2.4 * math.sin(2 * math.pi * 1.6 * t) * math.sin(math.pi * min(t, 1.5) / 1.5), 6))
    return samples


DELIVERY = '''# Fixed interface contract / 固定交付格式
Use StructureClaw tools and the designated engine to perform the issued task. Follow the original task's requested quantities and signed units.
Return one JSON object as the final response, with runIds=[the actual immutable StructureClaw run UUIDs], quantities=[{id,value,unit}], derived=[], and clarifications=[]. Use the exact public request IDs. A time-history signed peak also gives time in seconds; do not replace a signed peak with an unsigned maximum. Keep at least 8 significant digits. Never invent a run UUID. Report only requested quantities.
These are non-benchmark development probes. / 本题为非评测的开发探针。
'''


def probes():
    model = frame()
    modal_parameters = {'analysisType': 'modal', 'numModes': 2, 'direction': 'x'}
    transient_parameters = {'analysisType': 'time_history', 'timeStep': 0.02, 'duration': 2.0, 'dampingRatio': 0.05,
                            'direction': 'x', 'groundMotion': record(), 'groundMotionUnit': 'm/s2', 'monitorNodeIds': ['F2L']}
    yield ('V3-STD-861', 'modal', model, modal_parameters,
           '规定求解引擎：OpenSees。按附件建立两跨两层钢筋混凝土平面框架（XZ 平面），第二层只覆盖左跨，顶层梁向右悬挑，右柱柱脚铰接，首层右跨设一根两端铰接斜撑。'
           '节点集中质量见 nodes.csv，质量仅计 X 向，不考虑自重和其他质量来源。按 analysis-parameters.json 做模态分析，'
           '报告前两阶 X 向振型的周期、频率和有效质量。')
    yield ('V3-STD-862', 'transient', model, transient_parameters,
           '规定求解引擎：OpenSees。同一框架（附件）承受 X 向地面加速度 excitation.csv（m/s2，按行依次为 t=0、0.02 s…的采样），'
           '线弹性时程分析，Rayleigh 阻尼比 5%（按前两阶），时长和步长见 analysis-parameters.json。'
           '报告顶层左节点 F2L 在 t=0.4 s 的 X 向相对位移，以及 F2L 的 X 向带符号峰值相对位移及其时刻。')


def reference(kind, model, parameters):
    if kind == 'modal':
        md = modes(model)
        requests = [{'id': f'mode-{i + 1}-{field}', 'path': ['modes', i, field], 'unit': unit, 'value': value,
                     'tolerance': {'absolute': 1e-8, 'relative': 1e-6}}
                    for i in range(parameters['numModes'])
                    for field, unit, value in [('period', 's', md['periods'][i]), ('frequency', 'Hz', 1 / md['periods'][i]),
                                               ('effectiveMass', 'tonne', md['effectiveMass'][i])]]
        checks = [{'method': 'independent-condensed-K-M-eigenproblem', 'periods': md['periods']}]
    else:
        rows, check = transient(model, parameters)
        values = [row['nodes']['F2L']['ux'] for row in rows]
        peak = max(range(len(values)), key=lambda i: abs(values[i]))
        requests = [
            {'id': 'F2L-ux-at-0.4s', 'path': ['timeHistory', 19, 'nodes', 'F2L', 'ux'], 'unit': 'm', 'value': values[19],
             'tolerance': {'absolute': 1e-9, 'relative': 1e-6}},
            {'id': 'F2L-signed-peak-ux', 'path': ['timeHistory', '*', 'nodes', 'F2L', 'ux'], 'operation': 'max_abs', 'unit': 'm',
             'value': values[peak], 'time': rows[peak]['time'], 'tolerance': {'absolute': 1e-9, 'relative': 1e-6}},
        ]
        checks = [check]
    return {'kind': kind, 'engine': 'OpenSees', 'model': model, 'parameters': parameters, 'requests': requests,
            'reportIds': [q['id'] for q in requests], 'derived': [], 'clarificationFields': [], 'referenceChecks': checks}


def documents(target, kind, model, parameters, instruction, ref):
    def write(name, value):
        (target / name).write_text(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n')
    write('nodes.csv', table(['node', 'x_m', 'y_m', 'z_m', 'ux_fixed', 'uy_fixed', 'uz_fixed', 'rx_fixed', 'ry_fixed', 'rz_fixed', 'mass_tonne'],
                             [[n['id'], n['x'], n['y'], n['z'], *map(int, n['restraints']), n.get('mass', '')] for n in model['nodes']]))
    write('members.csv', table(['member', 'i', 'j', 'kind', 'material', 'section', 'roll_deg', 'local_bending_releases'],
                               [[e['id'], *e['nodes'], e['type'], e['material'], e['section'], 0, '{}'] for e in model['elements']]))
    write('materials.csv', table(['id', 'name', 'category', 'E_MPa', 'G_MPa', 'nu', 'rho_kg_per_m3'],
                                 [[m['id'], m['name'], m['category'], m['E'], m['G'], m['nu'], m['rho']] for m in model['materials']]))
    write('sections.json', model['sections'])
    write('analysis-control.json', model['analysis_control'])
    write('loads.json', [])
    public = deepcopy(parameters)
    if 'groundMotion' in public:
        write('excitation.csv', table(['sample', 'acceleration'], list(enumerate(public.pop('groundMotion')))))
        public['groundMotionFile'] = 'excitation.csv'
    write('analysis-parameters.json', public)
    write('task.json', {'caseId': target.parent.parent.name, 'turnId': 't1', 'engine': 'OpenSees', 'analysis': kind, 'instruction': instruction,
                        'requests': [{k: v for k, v in q.items() if k not in ['value', 'tolerance', 'time']} for q in ref['requests']],
                        'reportIds': ref['reportIds']})
    write('delivery.md', DELIVERY)


def geometry(model):
    low = [min(float(n.get(k, 0)) for n in model['nodes']) for k in 'xyz']
    points = {n['id']: tuple(round(float(n.get(k, 0)) - low[i], 8) for i, k in enumerate('xyz')) for n in model['nodes']}
    key = sha(json.dumps(sorted(points.values()), separators=(',', ':')).encode())
    edges = {json.dumps([*sorted([points[e['nodes'][0]], points[e['nodes'][1]]]), 'axial' if e['type'] in ['brace', 'truss'] else 'frame'],
                        separators=(',', ':')) for e in model['elements']}
    return key, edges


def v3_models():
    manifest_path = bench / 'corpora/research300-v3-v1/manifest.json'
    manifest = json.loads(manifest_path.read_bytes())

    def walk(value):
        if isinstance(value, dict):
            if isinstance(value.get('nodes'), list) and isinstance(value.get('elements'), list) \
                    and value.get('coordinate_system', {}).get('dimension') in ['2d', '3d']:
                yield value
            for item in value.values():
                yield from walk(item)
        elif isinstance(value, list):
            for item in value:
                yield from walk(item)
    for case in manifest['cases']:
        for turn in case['turns']:
            yield from walk(json.loads((manifest_path.parent / turn['private']).read_bytes()))


def screen(models):
    fingerprints, shapes, count = set(), {}, 0
    for model in v3_models():
        fingerprints.add(v2_models.topology_fingerprint(model))
        key, edges = geometry(model)
        shapes.setdefault(key, []).append(edges)
        count += 1
    for model in models:
        if v2_models.topology_fingerprint(model) in fingerprints:
            raise SystemExit('A probe shares a topology fingerprint with a v3 model; change the probe')
        key, edges = geometry(model)
        if any(len(edges & other) / len(edges | other) >= 0.9 for other in shapes.get(key, [])):
            raise SystemExit('A probe shares coordinate geometry with a v3 model; change the probe')
    return {'v3ModelsExamined': count, 'v3TopologyFingerprints': len(fingerprints), 'probeMatches': 0}


def main():
    items = list(probes())
    screening = screen([model for _, _, model, _, _ in items])
    out.mkdir(parents=True)
    cases, references = [], {}
    for case_id, kind, model, parameters, instruction in items:
        target = out / 'cases' / case_id / 'public' / 't1'
        target.mkdir(parents=True)
        ref = reference(kind, model, parameters)
        documents(target, kind, model, parameters, instruction, ref)
        private = out / 'cases' / case_id / 'private' / 't1.json'
        private.parent.mkdir()
        private.write_text(json.dumps(ref, ensure_ascii=False, indent=2) + '\n')
        references[f'{case_id}/t1'] = {'path': private.relative_to(out).as_posix(), 'sha256': sha(private.read_bytes())}
        cases.append({'id': case_id, 'family': 'STD', 'engine': 'OpenSees', 'analysis': kind, 'turns': [{'id': 't1'}]})
    (out / 'manifest.json').write_text(json.dumps({'edition': 'structureclaw-dynamic-probes-v1', 'role': 'non-benchmark development probes',
                                                    'screening': screening, 'cases': cases}, indent=2) + '\n')
    (out / 'reference-map.json').write_text(json.dumps(references, indent=2) + '\n')
    print(json.dumps({'probes': [c['id'] for c in cases], **screening}))


if __name__ == '__main__':
    main()
