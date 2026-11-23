"""Deterministic physical-member refinement shared by commercial adapters.

Load breakpoints and optionally existing axial nodes connect segments. Source IDs, geometry,
loads and physical end releases are preserved by the returned mapping; native
execution and result/section conventions remain the adapter's responsibility.
"""
from __future__ import annotations
import copy
import hashlib
import json
import math


def _hash(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'),
                                    ensure_ascii=False, allow_nan=False).encode()).hexdigest()


def compile_load_breakpoints(model: dict, *, engine: str, beam_hinges, node_fields=None,
                             connect_existing_nodes=False, connection_nodes=()) -> tuple[dict, dict | None]:
    nodes = {row['id']: row for row in model['nodes']}
    connections = dict(nodes)
    for node in connection_nodes:
        if node['id'] in connections:
            raise ValueError('Reserved mesh node ID collision / 分段节点 ID 冲突')
        connections[node['id']] = node
    mesh_nodes = set(nodes)
    elements = {row['id']: row for row in model['elements']}
    loads = [load for case in model.get('load_cases', []) for load in case['loads']]
    mesh = copy.deepcopy(model)
    mesh['elements'] = []
    mappings, chains = {}, {}
    connected_axial_nodes = False
    for member in model['elements']:
        first, last = [nodes[key] for key in member['nodes']]
        length = math.dist([first[k] for k in ('x', 'y', 'z')], [last[k] for k in ('x', 'y', 'z')])
        cuts = {0., length}
        for load in loads:
            if load.get('element') != member['id']:
                continue
            if load['type'] == 'point':
                cuts.add(float(load['position']))
            elif load['type'] in ('distributed', 'uniform'):
                start, end = float(load.get('start', 0)), float(load.get('end', length))
                if end <= start or load.get('distribution', 'uniform') != 'uniform' or load.get('points'):
                    raise ValueError('Load refinement requires a positive uniform interval / 荷载分段需要有效均布区间')
                cuts.update((start, end))
        if any(not math.isfinite(x) or not 0 <= x <= length for x in cuts):
            raise ValueError('Member load position outside physical member / 构件荷载位置越界')
        existing = {}
        if connect_existing_nodes and member['type'] == 'beam':
            direction = [(last[k]-first[k])/length for k in ('x', 'y', 'z')]
            for node in connections.values():
                if node['id'] in member['nodes']:
                    continue
                position = sum((node[k]-first[k])*d for k, d in zip(('x', 'y', 'z'), direction))
                point = [first[k]+position*d for k, d in zip(('x', 'y', 'z'), direction)]
                if not 1e-7 < position < length-1e-7 or math.dist(point, [node[k] for k in ('x', 'y', 'z')]) > 1e-7:
                    continue
                position = next((cut for cut in cuts if abs(cut-position) <= 8*math.ulp(max(1., length))), position)
                if position in existing:
                    raise ValueError('Ambiguous axial mesh node / 构件轴线上节点不唯一')
                existing[position] = node['id']
                cuts.add(position)
                connected_axial_nodes = True
        cuts = sorted(cuts)
        if len(cuts) == 2:
            mesh['elements'].append(copy.deepcopy(member))
            mappings[member['id']] = [{'id': member['id'], 'start': 0., 'end': length}]
            chains[member['id']] = {0.: first['id'], length: last['id']}
            continue
        if member['type'] != 'beam' or member.get('offsets'):
            raise ValueError('Load refinement requires a beam without offsets / 荷载分段需要无偏移的梁')
        releases = beam_hinges(member)
        chain = [first['id']]
        for i, position in enumerate(cuts[1:-1], 1):
            if position in existing:
                key = existing[position]
                if key not in mesh_nodes:
                    mesh['nodes'].append(copy.deepcopy(connections[key]))
                    mesh_nodes.add(key)
                chain.append(key)
                continue
            key = f'__{engine}__{member["id"]}__n{i}'
            if key in nodes:
                raise ValueError('Reserved mesh node ID collision / 分段节点 ID 冲突')
            node = {'id': key, **{k: first[k]+position/length*(last[k]-first[k]) for k in ('x', 'y', 'z')}}
            if node_fields is not None:
                node.update(node_fields(member))
            mesh['nodes'].append(node)
            chain.append(key)
        chain.append(last['id'])
        mappings[member['id']] = []
        chains[member['id']] = dict(zip(cuts, chain))
        for i, (start, end) in enumerate(zip(cuts, cuts[1:]), 1):
            key = f'__{engine}__{member["id"]}__s{i}'
            if key in elements:
                raise ValueError('Reserved mesh member ID collision / 分段构件 ID 冲突')
            segment = {**copy.deepcopy(member), 'id': key, 'nodes': chain[i-1:i+1]}
            segment.pop('releases', None)
            outer = {}
            if i == 1 and releases[0]:
                outer['i'] = {'ry': True, 'rz': True}
            if i == len(cuts)-1 and releases[1]:
                outer['j'] = {'ry': True, 'rz': True}
            if outer:
                segment['releases'] = outer
            mesh['elements'].append(segment)
            mappings[member['id']].append({'id': key, 'start': start, 'end': end})
            references = mesh.setdefault('metadata', {}).get('elementReferenceVectors', {})
            if member['id'] in references:
                references[key] = references[member['id']]
    if not any(len(rows) > 1 for rows in mappings.values()) and not any(load['type'] == 'point' for load in loads):
        return model, None
    for case in mesh['load_cases']:
        compiled = []
        for load in case['loads']:
            if load['type'] == 'point':
                compiled.append({**{k: v for k, v in load.items() if k not in {'element', 'position'}},
                                 'type': 'nodal', 'node': chains[load['element']][float(load['position'])]})
            elif load['type'] in ('distributed', 'uniform'):
                rows = mappings[load['element']]
                for segment in rows:
                    if float(load.get('start', 0)) <= segment['start'] and segment['end'] <= float(load.get('end', rows[-1]['end'])):
                        entry = {k: v for k, v in load.items() if k not in {'start', 'end'}}
                        entry['element'] = segment['id']
                        if 'id' in entry:
                            entry['id'] += ':'+segment['id']
                        compiled.append(entry)
            else:
                compiled.append(load)
        case['loads'] = compiled
    metadata = mesh.get('metadata', {})
    if 'elementReferenceVectors' in metadata:
        ids = {element['id'] for element in mesh['elements']}
        metadata['elementReferenceVectors'] = {key: value for key, value in metadata['elementReferenceVectors'].items() if key in ids}
    receipt = {'schema': f'sclaw-{engine}-physical-mesh/v1', 'physicalModelHash': _hash(model),
               'compiledModelHash': _hash(mesh), 'members': mappings,
               'physicalNodeIds': list(nodes), 'positionUnit': 'm',
               'reason': ('native-connected-axial-node-and-load-breakpoint-segments' if connected_axial_nodes else
                          'native-connected-load-breakpoint-segments')}
    return mesh, receipt

