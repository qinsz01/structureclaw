"""Observe OpenSeesPy calls in codegen processes; never print or expose the log to the agent."""
import functools
import importlib.abc
import importlib.machinery
import json
import math
import os
import sys
import types

_log = os.environ.pop('SCLAW_OPS_LOG', None)
_file = open(_log, 'a', encoding='utf8') if _log else None


def _json(value):
    if isinstance(value, float) and not math.isfinite(value):
        return repr(value)
    if isinstance(value, (list, tuple)):
        return [_json(item) for item in value]
    if isinstance(value, dict):
        return {str(key): _json(item) for key, item in value.items()}
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    return repr(value)


def _wrap(name, function):
    @functools.wraps(function)
    def call(*args, **kwargs):
        row = {'command': name, 'args': _json(args), 'kwargs': _json(kwargs)}
        try:
            result = function(*args, **kwargs)
        except BaseException as error:
            row['error'] = type(error).__name__ + ': ' + str(error)
            raise
        else:
            row['result'] = _json(result)
            return result
        finally:
            # Observation must not change a solver return value or exception, even on a logging failure.
            try:
                _file.write(json.dumps(row, ensure_ascii=False, allow_nan=False) + '\n')
                _file.flush()
            except Exception:
                pass
    return call


class _Finder(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path=None, target=None):
        if fullname != 'openseespy.opensees':
            return None
        spec = importlib.machinery.PathFinder.find_spec(fullname, path)
        if spec is None or spec.loader is None:
            return None
        original = spec.loader

        class Loader(importlib.abc.Loader):
            def create_module(self, spec):
                return original.create_module(spec)

            def exec_module(self, module):
                original.exec_module(module)
                for name, function in list(vars(module).items()):
                    if isinstance(function, types.BuiltinFunctionType):
                        setattr(module, name, _wrap(name, function))

        spec.loader = Loader()
        return spec


if _log:
    sys.meta_path.insert(0, _Finder())
