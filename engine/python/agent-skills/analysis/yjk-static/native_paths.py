"""Keep descriptive project titles separate from Windows native basenames."""
import hashlib
import re


def valid_basename(name):
    if (not isinstance(name, str) or not name or name in {'.', '..'}
            or name.endswith(('.', ' '))
            or re.search(r'[<>:"/\\|?*\x00-\x1f]', name)):
        return False
    stem = name.split('.')[0].upper()
    return stem not in {'CON', 'PRN', 'AUX', 'NUL',
                       *('COM' + str(i) for i in range(1, 10)),
                       *('LPT' + str(i) for i in range(1, 10))}


def native_project_name(title):
    """Preserve safe existing names; deterministically encode unsafe titles.

    The model's display title is never edited. A slash in that valid title
    must not be passed to CreateYDB, whose invalid-path handling can terminate
    the native process instead of returning a Python error.
    """
    title = str(title or 'sc_model')
    if valid_basename(title) and len(title.encode('utf8')) <= 80:
        return title
    return 'sc_model_' + hashlib.sha256(title.encode('utf8')).hexdigest()[:16]


def validate_exchange_filename(filename):
    if not valid_basename(filename) or not filename.lower().endswith('.ydb'):
        raise ValueError('YJK exchange filename must be a Windows .ydb basename, without path separators or reserved names')
