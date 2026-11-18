"""Validate explicit V2 load kind and units before any adapter can ignore them."""

import math


def validate_load_contract(load):
    kind = str(load.get('type', '')).lower()
    if kind not in {'', 'nodal', 'distributed', 'point', 'displacement', 'settlement'}:
        raise ValueError(f"Unsupported structural load type '{kind}'")
    if 'load_type' in load:
        raise ValueError("Use the explicit V2 load.type field; load_type cannot be ignored")
    member = any(load.get(k) is not None for k in ('element', 'elementId', 'element_id'))
    node = any(load.get(k) is not None for k in ('node', 'nodeId', 'node_id'))
    kind = kind or ('distributed' if member else 'nodal')
    if node == member:
        raise ValueError('Every structural load must target exactly one node or element / 每个荷载必须明确作用于一个节点或构件')
    if kind in {'nodal', 'displacement', 'settlement'} and not node:
        raise ValueError(f"Load type '{kind}' must target a node / '{kind}' 荷载必须作用于节点")
    if kind in {'point', 'distributed'} and not member:
        raise ValueError(f"Load type '{kind}' must target an element / '{kind}' 荷载必须作用于构件")
    if kind == 'point':
        try:
            position = float(load.get('position'))
        except (TypeError, ValueError) as error:
            raise ValueError('Member point load requires a finite nonnegative position in m / 构件集中荷载必须指定有限非负的作用位置（m）') from error
        if not math.isfinite(position) or position < 0:
            raise ValueError('Member point load requires a finite nonnegative position in m / 构件集中荷载必须指定有限非负的作用位置（m）')
    _validate_load_profile(load, kind)
    _validate_load_units(load, kind)


def _validate_load_profile(load, kind):
    syntax = ('Use type="distributed", distribution="piecewise_linear", '
              'points=[{"position":0,"wz":0},{"position":1,"wz":-10}]; '
              'point position is a fraction of the full member length (0..1), '
              'wx/wy/wz are signed kN/m; start/end are metres.')
    unit_fields = {'unit', 'units'} | {key for name in ('force', 'moment', 'distributed', 'length', 'position', 'displacement', 'rotation')
                                     for key in (name + '_unit', name + 'Unit')}
    known = {'id', 'type', 'node', 'nodeId', 'node_id', 'element', 'elementId', 'element_id',
             'reference_frame', 'source', 'description', 'extra', 'metadata', 'direction', 'axis',
             'q', 'w', 'value', 'magnitude', 'forces', 'position', 'start', 'end', 'distribution', 'points',
             'fx', 'fy', 'fz', 'mx', 'my', 'mz', 'wx', 'wy', 'wz', 'ux', 'uy', 'uz', 'rx', 'ry', 'rz',
             'Fx', 'Fy', 'Fz', 'Mx', 'My', 'Mz', 'momentX', 'momentY', 'momentZ',
             'wx_start', 'wx_end', 'wy_start', 'wy_end', 'wz_start', 'wz_end'} | unit_fields
    if load.get('source') in ('story_floor_loads', 'storyFloorLoad'):
        # Existing generated floor-load provenance, not alternative intensities.
        known |= {'load_kind', 'profile', 'panel', 'tributarySegmentLength', 'elementLength', 'story'}
    unknown = load.keys() - known
    if unknown:
        raise ValueError('Unknown load fields: ' + ', '.join(sorted(unknown)) +
                         '. Use wx/wy/wz for member line loads, fx/fy/fz/mx/my/mz for point or nodal loads. ' + syntax)
    if 'points' in load and load.get('distribution') != 'piecewise_linear':
        raise ValueError('Load points require distribution="piecewise_linear". ' + syntax)
    if 'distribution' in load and (kind != 'distributed' or load['distribution'] not in ('uniform', 'piecewise_linear')):
        raise ValueError('Unsupported load distribution for this load type. ' + syntax)
    # These alternative profile/position fields were accepted but never applied.
    ignored = {'wx_start', 'wx_end', 'wy_start', 'wy_end', 'wz_start', 'wz_end'} & load.keys()
    if kind != 'distributed':
        ignored |= {'start', 'end'} & load.keys()
    if kind != 'point':
        ignored |= {'position'} & load.keys()
    if kind not in ('displacement', 'settlement'):
        ignored |= {'ux', 'uy', 'uz', 'rx', 'ry', 'rz'} & load.keys()
    else:
        ignored |= {'fx', 'fy', 'fz', 'mx', 'my', 'mz', 'forces', 'wx', 'wy', 'wz'} & load.keys()
    if kind == 'nodal':
        ignored |= {'q', 'w'} & load.keys()
        if not load.get('direction', load.get('axis')):
            ignored |= {'value', 'magnitude'} & load.keys()
    if kind == 'point' or load.get('distribution') == 'piecewise_linear':
        ignored |= {'q', 'w', 'value', 'magnitude', 'direction', 'axis'} & load.keys()
    if 'forces' in load and not isinstance(load['forces'], list):
        raise ValueError('Load forces must contain [fx, fy, fz, mx, my, mz]')
    if ignored:
        raise ValueError('Unsupported load fields: ' + ', '.join(sorted(ignored)) + '. ' + syntax)
    direction = str(load.get('direction', load.get('axis', ''))).lower()
    suppressed = {'z': ('wy',), 'local-z': ('wy',), '2': ('wy',),
                  'y': ('wz',), 'local-y': ('wz',), '1': ('wz',),
                  'x': ('wy', 'wz'), 'local-x': ('wy', 'wz'), '0': ('wy', 'wz')}
    components = ()
    if load.get('distribution') == 'piecewise_linear':
        components = ('wx', 'wy', 'wz')
    elif kind == 'distributed':
        components = suppressed.get(direction, ())
    try:
        overridden = [k for k in components if k in load and float(load[k]) != 0]
    except (TypeError, ValueError) as error:
        raise ValueError('Load components must be finite numbers. ' + syntax) from error
    if overridden:
        raise ValueError('Load components would be ignored: ' + ', '.join(overridden) +
                         '. For PWL put intensities in points; for a uniform vector use wx/wy/wz without direction/axis. ' + syntax)
    if load.get('distribution') != 'piecewise_linear':
        return
    points = load.get('points')
    if not isinstance(points, list) or len(points) < 2:
        raise ValueError('Piecewise-linear loads require at least two points. ' + syntax)
    previous = -1.0
    for point in points:
        if not isinstance(point, dict) or 'position' not in point or set(point) - {'position', 'wx', 'wy', 'wz'} - unit_fields:
            raise ValueError('Each PWL point requires position and only wx/wy/wz components. ' + syntax)
        try:
            position = float(point['position'])
            values = [float(point[k]) for k in ('wx', 'wy', 'wz') if k in point]
        except (TypeError, ValueError) as error:
            raise ValueError('PWL positions and components must be finite numbers. ' + syntax) from error
        if not math.isfinite(position) or not 0 <= position <= 1 or position <= previous:
            raise ValueError('PWL positions must be strictly increasing fractions in 0..1. ' + syntax)
        if not values or not all(math.isfinite(v) for v in values):
            raise ValueError('Each PWL point requires finite wx/wy/wz components. ' + syntax)
        previous = position


def _validate_load_units(load, kind):
    """Profile points inherit their member target; validate only their units here."""
    canonical = {'force':'kN', 'moment':'kN.m', 'distributed':'kN/m',
                 'length':'m', 'position':'m', 'displacement':'m', 'rotation':'rad'}

    def require_unit(value, expected, field):
        if not isinstance(value, str) or value.replace('·', '.').replace('*', '.') != expected:
            raise ValueError(f"V2 load {field} must be '{expected}'; convert explicit source units before analysis")

    for name, expected in canonical.items():
        for key in (f'{name}_unit', f'{name}Unit'):
            if key in load:
                require_unit(load[key], expected, key)
    if 'units' in load:
        if not isinstance(load['units'], dict):
            raise ValueError('V2 load.units must explicitly map quantity names to canonical units')
        for name, value in load['units'].items():
            if name not in canonical:
                raise ValueError(f"Unknown V2 load quantity unit '{name}'")
            require_unit(value, canonical[name], f'units.{name}')
    if 'unit' in load:
        if kind == 'distributed':
            expected = 'kN/m'
        elif kind in {'displacement', 'settlement'}:
            translations = any(k in load for k in ('ux','uy','uz'))
            rotations = any(k in load for k in ('rx','ry','rz'))
            if translations and rotations:
                raise ValueError('Mixed translation/rotation requires explicit units mapping, not one unit')
            expected = 'rad' if rotations else 'm'
        else:
            forces = any(k in load for k in ('fx','fy','fz','forces'))
            moments = any(k in load for k in ('mx','my','mz')) or str(load.get('direction',load.get('axis',''))) in {'mx','my','mz','rx','ry','rz'}
            if forces and moments:
                raise ValueError('Mixed force/moment load requires explicit units mapping, not one unit')
            expected = 'kN.m' if moments else 'kN'
        require_unit(load['unit'], expected, 'unit')
    if isinstance(load.get('points'), list):
        for point in load['points']:
            if not isinstance(point, dict):
                raise ValueError('Piecewise load points must be objects')
            _validate_load_units(point, 'distributed')
