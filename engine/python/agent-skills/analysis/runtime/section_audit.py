"""Recognize section input records that do not override elastic properties.

The engineering boundary verifies user/attachment evidence. This module only
separates known records for lossless commercial projection; it never certifies
their claims, edits a physical field or treats an unknown extension as a label.
"""
from __future__ import annotations

import math
import re
import sys


PROPERTY_POWER = {
    'A': 2, 'As': 2, 'Asy': 2, 'Asz': 2, 'Iy': 4, 'Iz': 4, 'J': 4,
    'Wx': 3, 'Wz': 3, 'Wnx': 3, 'S': 3, 'Sz': 3,
    'tw': 1, 'tz': 1, 'b': 1, 't': 1, 'imin': 1,
}
SOURCES = {'user', 'attachment', 'rule', 'geometry'}
PATH = re.compile(r'(shape|dimensions|properties)\.([A-Za-z][A-Za-z0-9_]*)')
DIAGNOSTICS = {
    'SECTION_CATALOG_LABEL', 'SECTION_TYPE_CONFLICT', 'SECTION_DIMENSION_CONFLICT',
    'SECTION_GEOMETRY_UNVERIFIED', 'SECTION_FILLET_IGNORED',
    'SECTION_PROPERTY_GEOMETRY_DELTA', 'SECTION_PROVENANCE_CONFLICT',
}


def _finite(value):
    return type(value) in (int, float) and math.isfinite(value)


def _text(value):
    return isinstance(value, str) and bool(value.strip())


def _keys(value, allowed):
    return isinstance(value, dict) and not set(value) - set(allowed)


def _derived(value, section):
    shape, props = section.get('shape'), section.get('properties') or {}
    return (_keys(value, {'method', 'fields', 'shape'}) and value.get('method') == 'section-geometry-v1'
            and isinstance(value.get('fields'), list) and bool(value['fields'])
            and all(isinstance(k, str) and k in {'A', 'Iy', 'Iz', 'J'} and _finite(props.get(k)) for k in value['fields'])
            and len(set(value['fields'])) == len(value['fields'])
            and isinstance(shape, dict) and value.get('shape') == shape
            and shape.get('kind') in {'rectangular', 'circular', 'pipe', 'hollow-circular', 'I', 'H', 'built-up-I', 'box', 'built-up-box'}
            and (shape['kind'] not in {'box', 'built-up-box'} or 'J' not in value['fields']))


def _provenance(value, section):
    if not value or not _keys(value, {'shape', 'dimensions', 'properties', 'propertyFields'}):
        return False
    for key, source in value.items():
        if key == 'propertyFields':
            if (not isinstance(source, dict) or any(k not in PROPERTY_POWER or not isinstance(v, str)
                    or v not in SOURCES or not _finite((section.get('properties') or {}).get(k)) for k, v in source.items())):
                return False
        elif not isinstance(source, str) or source not in SOURCES:
            return False
    return value.get('properties') != 'geometry' or _derived((section.get('extra') or {}).get('derived_properties'), section)


def _evidence(value):
    return isinstance(value, dict) and all(PATH.fullmatch(key)
        and _keys(row, {'evidenceId', 'path', 'unit'}) and _text(row.get('evidenceId')) and _text(row.get('path'))
        and ('unit' not in row or _text(row['unit'])) for key, row in value.items())


def _rules(value, section, sections):
    if not isinstance(value, dict):
        return False
    for key, row in value.items():
        target = PATH.fullmatch(key)
        if (not target or not _keys(row, {'sourceSectionId', 'sourceField', 'factor', 'statement'})
                or not all(_text(row.get(k)) for k in ('sourceSectionId', 'sourceField', 'statement'))
                or not _finite(row.get('factor'))):
            return False
        source_path = PATH.fullmatch(row['sourceField'])
        if not source_path or target[1] != source_path[1]:
            return False
        if target[1] == 'properties' and (target[2] not in PROPERTY_POWER or PROPERTY_POWER[target[2]] != PROPERTY_POWER.get(source_path[2])):
            return False
        source = next((s for s in sections if s.get('id') == row['sourceSectionId']), {})
        before = (source.get(source_path[1]) or {}).get(source_path[2])
        after = (section.get(target[1]) or {}).get(target[2])
        if not _finite(before) or not _finite(after):
            return False
        expected = before * row['factor']
        if not _finite(expected) or abs(expected - after) > 32 * sys.float_info.epsilon * max(abs(expected), abs(after), math.ulp(0.0)):
            return False
    return True


def section_audit_fields(section: dict, sections: list[dict]) -> set[str]:
    extra = section.get('extra') or {}
    recognized = set()
    for key, value in extra.items():
        accepted = False
        if key == 'provenance':
            accepted = _provenance(value, section)
        elif key == 'derived_properties':
            accepted = _derived(value, section)
        elif key == 'evidence':
            accepted = _evidence(value)
        elif key == 'rules':
            accepted = _rules(value, section, sections)
        elif key in {'discarded_nonuser_properties', 'discarded_table_properties', 'property_geometry_delta'}:
            accepted = isinstance(value, dict) and all(k in PROPERTY_POWER and _finite(v) for k, v in value.items())
        elif key == 'section_diagnostics':
            accepted = isinstance(value, list) and all(_keys(row, {'code', 'severity', 'message'})
                and isinstance(row.get('code'), str) and row['code'] in DIAGNOSTICS
                and isinstance(row.get('severity'), str) and row['severity'] in {'info', 'warning'}
                and _keys(row.get('message'), {'en', 'zh'}) and _text(row['message'].get('en'))
                and _text(row['message'].get('zh')) for row in value)
        if accepted:
            recognized.add(key)
    return recognized
