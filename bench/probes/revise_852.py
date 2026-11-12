"""Revises the P4 YJK probe V3-STD-852 (a4 -> a5), as the user decided on 2026-11-12.

The a4 reference kept empty section properties while every correct run derives them from the
stated 600 x 600 mm geometry, so the full-model comparison rejected correct answers. a5 states
the geometry-derived properties explicitly in both the public model and the reference model.
Requests, values and tolerances are unchanged: the reported axial displacements do not depend
on them beyond A, which equals the derived value.

Usage: python bench/probes/revise_852.py <p4-probes-a4-dir> <new-output-dir>
"""
import hashlib
import json
import shutil
import sys
from pathlib import Path

source, out = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
CASE = 'V3-STD-852'
PROPERTIES = {'A': 0.36, 'Iy': 0.0108, 'Iz': 0.0108, 'J': 0.018252}  # 600 x 600 mm, as the engine derives them


def revise(model):
    for section in model['sections']:
        assert section['shape'] == {'kind': 'rectangular', 'B': 600, 'H': 600} and section['properties'] == {}
        section['properties'] = dict(PROPERTIES)
    return model


out.mkdir(parents=True)
shutil.copytree(source / 'cases' / CASE / 'public', out / 'cases' / CASE / 'public')
public = out / 'cases' / CASE / 'public' / 't1' / 'model.json'
public.write_text(json.dumps(revise(json.loads(public.read_text())), ensure_ascii=False, indent=2) + '\n')
ref = json.loads((source / 'cases' / CASE / 'private' / 't1.json').read_text())
revise(ref['model'])
private = out / 'cases' / CASE / 'private' / 't1.json'
private.parent.mkdir(parents=True)
private.write_text(json.dumps(ref, ensure_ascii=False, indent=2) + '\n')
(out / 'manifest.json').write_text(json.dumps({'edition': 'p4-probes-a5', 'revises': 'p4-probes-a4',
    'cases': [{'id': CASE, 'family': 'STD', 'engine': 'YJK', 'analysis': 'static', 'turns': [{'id': 't1'}]}]}, indent=2) + '\n')
(out / 'reference-map.json').write_text(json.dumps({f'{CASE}/t1': {'path': private.relative_to(out).as_posix(),
    'sha256': hashlib.sha256(private.read_bytes()).hexdigest()}}, indent=2) + '\n')
print('revised', CASE, '->', out)
