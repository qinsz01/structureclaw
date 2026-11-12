"""Helper for scripts run by StructureClaw's run_python tool.

Every call goes to the same tool handlers the agent uses, so models written, analyses run and
values queried from a script are versioned, captured and logged exactly as tool calls are.
"""
import json
import os
import urllib.request


class ToolError(Exception):
    pass


def call(tool, **args):
    """Calls a StructureClaw tool handler by name and returns its result."""
    request = urllib.request.Request(os.environ['SCLAW_RPC_URL'], data=json.dumps({'tool': tool, 'args': args}).encode('utf-8'),
                                     headers={'Content-Type': 'application/json', 'X-Sclaw-Token': os.environ['SCLAW_RPC_TOKEN']})
    with urllib.request.urlopen(request, timeout=3600) as response:
        reply = json.loads(response.read().decode('utf-8'))
    if 'error' in reply:
        raise ToolError(reply['error'])
    return reply['result']


def input_path(name):
    """File system path of an attachment, by its name (e.g. 't1/loads.json') or file name."""
    return call('locate_input', name=name)['path']


def read_json(name):
    with open(input_path(name), encoding='utf-8') as file:
        return json.load(file)


def read_text(name):
    with open(input_path(name), encoding='utf-8') as file:
        return file.read()


def model(version=None):
    """The current model, or a saved version, as a dict."""
    return call('get_model', **({} if version is None else {'version': version}))['model']


def write_model(model=None, patch=None, assumptions=None, note=None):
    args = {key: value for key, value in {'model': model, 'patch': patch, 'assumptions': assumptions, 'note': note}.items() if value is not None}
    return call('write_model', **args)


def run_analysis(**args):
    """Same arguments as the run_analysis tool: engine, type, loadCases, combinations, method, settings."""
    return call('run_analysis', **args)


def results(run_id):
    """A run's complete results: {"case:D": {"success": ..., "data": {...}}, ...}."""
    return call('get_results', runId=run_id)['results']


def query(run_id, items):
    """Same items as the query_results tool; the values are logged as evidence for the answer."""
    return call('query_results', runId=run_id, items=items)['values']
