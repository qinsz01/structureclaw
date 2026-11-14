"""Install the script file-access policy before executing model-written code."""
import json
import os
import re
import sys
import tempfile
import types

SHELLS = ('cmd', 'cmd.exe', 'command.com', 'powershell', 'powershell.exe', 'pwsh', 'pwsh.exe', 'sh', 'bash', 'dash', 'zsh', 'ksh')


def main():
    script = sys.argv[1]
    with open(script, encoding='utf8') as file:
        code = compile(file.read(), script, 'exec')
    policy = json.loads(os.environ.pop('SCLAW_SCRIPT_POLICY'))
    # Open the observer's file before the hook; its descriptor is never supplied to user code.
    denied = open(policy['denied'], 'a', encoding='utf8')

    def canonical(value, directory=None):
        if isinstance(value, int):
            raise ValueError('directory descriptors are not allowed')
        value = os.fsdecode(value)
        if directory is not None and not os.path.isabs(value):
            raise ValueError('relative paths with directory descriptors are not allowed')
        return os.path.normcase(os.path.realpath(value))

    def roots(paths):
        return tuple(canonical(value) for value in paths if value)

    temporary = tempfile.gettempdir()
    private = canonical(os.path.dirname(policy['denied']))
    writable = roots([os.getcwd(), temporary])
    # pythonnet probes the system CLR directory when loading the YJK interface.
    clr = os.path.join(os.environ.get('SystemRoot', r'C:\Windows'), 'Microsoft.NET',
                       'Framework64' if sys.maxsize > 2**32 else 'Framework', 'v4.0.30319') if os.name == 'nt' else None
    readable = roots([*policy['read'], sys.prefix, sys.base_prefix, temporary, clr])
    files = roots(policy['write'])
    own = (canonical(script),)  # Tracebacks read the script's own lines.

    def inside(value, folders, directory=None):
        if isinstance(value, int) and directory is None:
            return True  # Already-open files, including stdin/stdout/stderr.
        value = canonical(value, directory)
        if value == private or value.startswith(private + os.sep):
            return False
        return any(value == folder or value.startswith(folder + os.sep) for folder in folders)

    def audit(event, args):
        allowed, reason = True, 'outside the allowed folders'
        try:
            if event == 'open':
                flags = args[2]
                writing = bool(flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND))
                allowed = inside(args[0], writable if writing else readable) or canonical(args[0]) in (files if writing else own)
            elif event in ('os.listdir', 'os.scandir', 'os.chdir'):
                allowed = inside(args[0] if args[0] is not None else os.getcwd(), readable)
            elif event in ('os.remove', 'os.rmdir', 'os.mkdir', 'os.chmod', 'os.chown', 'os.utime', 'os.truncate'):
                directory = args[-1] if event != 'os.truncate' else None
                allowed = inside(args[0], writable, directory if directory != -1 else None)
            elif event in ('os.rename', 'os.link', 'os.symlink'):
                # Both ends must be writable; links must not expose a read-only tree for writing.
                allowed = inside(args[0], writable) and inside(args[1], writable)
                if len(args) > 2:
                    allowed = allowed and all(value in (None, -1) for value in args[2:])
            elif event in ('subprocess.Popen', 'os.exec', 'os.posix_spawn', 'os.spawn'):
                executable = args[1] if event == 'os.spawn' else args[0]
                if event == 'subprocess.Popen' and executable is None:
                    command = args[1]
                    executable = command[0] if isinstance(command, (list, tuple)) else re.match(r'\s*("[^"]*"|\S+)', command).group(1).strip('"')
                executable = os.fsdecode(executable)
                name = os.path.basename(executable).lower()
                if name in SHELLS or name.endswith(('.bat', '.cmd', '.ps1')) or name.startswith('python'):
                    # A shell or a second interpreter would run without this policy.
                    allowed, reason = False, 'shells and new Python processes are not allowed; start the program directly'
                else:
                    allowed = os.path.isabs(executable) and inside(executable, readable)
                if event == 'subprocess.Popen' and args[2] is not None:
                    allowed = allowed and inside(args[2], readable)
            elif event in ('os.system', 'os.startfile', 'os.startfile/2', 'os.fork', 'os.forkpty'):
                allowed = False
        except (TypeError, ValueError, OSError, IndexError):
            allowed = False
        if not allowed:
            message = f'{event}: {reason}'
            denied.write(json.dumps({'event': event, 'args': repr(args), 'error': message}, ensure_ascii=False) + '\n')
            denied.flush()
            raise PermissionError(message)

    sys.addaudithook(audit)
    sys.argv = sys.argv[1:]
    module = types.ModuleType('__main__')
    module.__file__ = script
    sys.modules['__main__'] = module
    exec(code, vars(module))


if __name__ == '__main__':
    main()
