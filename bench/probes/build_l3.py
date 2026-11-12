"""Builds a non-benchmark L3 scenario probe (V3-STD-871) with the benchmark's own v3 generator.

The structure is the irregular frame of build.py, which was screened against all v3 models.
The v3 functions derive the area-load rules, the baseline and relocated scenarios and their
reference metrics, and write the construction-document packet, so the probe has exactly the
format and reference method of a v3 L3 task without using any v3 case.

Usage: python bench/probes/build_l3.py <bench-repo> <new-output-dir>
"""
import hashlib
import importlib.util
import json
import sys
from copy import deepcopy
from pathlib import Path

bench, out = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
sys.path.insert(0, str(bench))
from scripts.research300_v3.analyses import area_rules, revised_rules, static_reference  # noqa: E402
from scripts.research300_v3.documents import write, write_public  # noqa: E402


spec = importlib.util.spec_from_file_location('probe_structures', Path(__file__).resolve().parent / 'structures.py')
probe_structures = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe_structures)
frame = probe_structures.frame


CASE_ID, SEED = 'V3-STD-871', 23


def template():
    model = frame()
    for node in model['nodes']:
        node.pop('mass', None)
    model['analysis_control'] = {key: False for key in ['self_weight', 'rigid_floor', 'p_delta', 'rigid_offsets', 'construction_stage']}
    model['stories'] = []
    for material in model['materials']:  # v3 templates name the material class `type`
        material['type'] = material.pop('category')
    return model


def main():
    model = template()
    rules = area_rules(model, SEED)
    scenarios = [{'id': 'baseline', **static_reference(model, rules)},
                 {'id': 'relocated', **static_reference(model, revised_rules(model, rules, SEED))}]
    ref = {'kind': 'analysis', 'engine': 'OpenSees', 'scenarios': scenarios,
           'tolerance': {'relative': 1e-6, 'displacementAbsolute': 1e-8, 'forceAbsolute': 1e-6}}
    case = {'id': CASE_ID, 'family': 'STD', 'level': 'L3', 'engine': 'OpenSees', 'analysis': 'static', 'seed': SEED, 'rounds': 1,
            'title': '不规则两跨框架屋面分区荷载对比（非评测探针）', 'model': deepcopy(model)}
    instruction = ('依据首轮完整工程资料建立物理模型、转换荷载并完成 task.json 的全部设计/分析要求。'
                   ' 比较 baseline 和 relocated 两种使用分区的全局控制指标及其相对变化；总 Q 不变，需重算分配和控制位置。')
    public = out / 'cases' / CASE_ID / 'public' / 't1'
    private = out / 'cases' / CASE_ID / 'private' / 't1.json'
    write_public(public, case, ref, 1, instruction)
    write(private, ref)
    reference = {'path': private.relative_to(out).as_posix(), 'sha256': hashlib.sha256(private.read_bytes()).hexdigest()}
    write(out / 'manifest.json', {'edition': 'structureclaw-l3-probe-v1', 'role': 'non-benchmark development probe',
                                  'cases': [{'id': CASE_ID, 'family': 'STD', 'level': 'L3', 'engine': 'OpenSees', 'analysis': 'static', 'turns': [{'id': 't1'}]}]})
    write(out / 'reference-map.json', {f'{CASE_ID}/t1': reference})
    print(json.dumps({'probe': CASE_ID, 'files': sorted(p.name for p in public.iterdir()),
                      'metrics': {s['id']: {k: v['value'] for k, v in s['metrics'].items()} for s in scenarios}}, ensure_ascii=False))


if __name__ == '__main__':
    main()
