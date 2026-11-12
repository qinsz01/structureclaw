"""Builds a non-benchmark L4 project probe (V3-STD-881) with the benchmark's own v3 generator.

The primary structure is the irregular frame of build.py, which was screened against all v3
models. The v3 functions add the upper distribution beam, the one-way transfer, the 27 catalogue
designs with their independently computed truth, and the construction-document packet, so the
probe has exactly the format and reference method of a v3 L4 task without using any v3 case.

Usage: python bench/probes/build_l4.py <bench-repo> <new-output-dir>
"""
import hashlib
import importlib.util
import json
import sys
from copy import deepcopy
from pathlib import Path

bench, out = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
sys.path.insert(0, str(bench))
from scripts.research300_v3.projects import reference  # noqa: E402
from scripts.research300_v3.documents import write, write_public  # noqa: E402

spec = importlib.util.spec_from_file_location('probe_l3', Path(__file__).resolve().parent / 'build_l3.py')
CASE_ID, SEED = 'V3-STD-881', 29


def template():
    # Same primary template as the L3 probe. Loading build_l3 runs only its imports and argument read.
    l3 = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(l3)
    model = l3.template()
    # The project catalogue resizes declared rectangles; these sections are rectangles given by A, Iy and Iz.
    for section in model['sections']:
        props = section['properties']
        depth, width = (12 * props['Iy'] / props['A']) ** 0.5, (12 * props['Iz'] / props['A']) ** 0.5
        section['shape'] = {'kind': 'rectangular', 'B': round(width * 1000, 6), 'H': round(depth * 1000, 6)}
    return model


def main():
    model = template()
    ref = reference(model, SEED, integration='one-way')
    case = {'id': CASE_ID, 'family': 'STD', 'level': 'L4', 'engine': 'OpenSees', 'analysis': 'project', 'integration': 'one-way',
            'seed': SEED, 'rounds': 1, 'title': '不规则框架上部分配梁截面方案比选（非评测探针）', 'model': deepcopy(model)}
    instruction = '依据首轮完整工程资料建立物理模型、转换荷载并完成 task.json 的全部设计/分析要求。'
    public = out / 'cases' / CASE_ID / 'public' / 't1'
    private = out / 'cases' / CASE_ID / 'private' / 't1.json'
    write_public(public, case, ref, 1, instruction)
    write(private, ref)
    reference_entry = {'path': private.relative_to(out).as_posix(), 'sha256': hashlib.sha256(private.read_bytes()).hexdigest()}
    write(out / 'manifest.json', {'edition': 'structureclaw-l4-probe-v1', 'role': 'non-benchmark development probe',
                                  'cases': [{'id': CASE_ID, 'family': 'STD', 'level': 'L4', 'engine': 'OpenSees', 'analysis': 'project', 'turns': [{'id': 't1'}]}]})
    write(out / 'reference-map.json', {f'{CASE_ID}/t1': reference_entry})
    print(json.dumps({'probe': CASE_ID, 'files': sorted(p.relative_to(public).as_posix() for p in public.rglob('*') if p.is_file()),
                      'optimal': ref['optimalDesigns'], 'difficulty': ref['difficultyEvidence']}, ensure_ascii=False))


if __name__ == '__main__':
    main()
