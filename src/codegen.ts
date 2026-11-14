// Commercial codegen uses only a vendor interpreter and an operator-provided official-docs directory.
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { SCRIPT_PYTHON } from './engine.ts';

export function codegenRuntime(engine = 'OpenSees', env = process.env, platform: string = process.platform) {
  const name = engine.toUpperCase();
  if (!['PKPM', 'YJK'].includes(name)) return { python: SCRIPT_PYTHON };
  const python = env[`SCLAW_CODEGEN_${name}_PYTHON`] ?? (name === 'YJK' ? env.YJK_PYTHON_BIN : undefined);
  const docs = env.SCLAW_VENDOR_DOCS ? path.join(env.SCLAW_VENDOR_DOCS, name.toLowerCase()) : undefined;
  const problem = platform !== 'win32' ? `${name} codegen requires a Windows host`
    : !python || !existsSync(python) ? `Set SCLAW_CODEGEN_${name}_PYTHON to the vendor Python executable`
    : !docs || !existsSync(docs) || !statSync(docs).isDirectory() ? `Set SCLAW_VENDOR_DOCS to an official-docs root containing ${name.toLowerCase()}/`
    : undefined;
  const root = env[`SCLAW_CODEGEN_${name}_ROOT`] || (python ? path.dirname(python) : undefined);
  // The official PKPM example points JWSCYCLE at a project by writing this file in the installation.
  const writes = name === 'PKPM' && root ? [path.join(root, 'PkpmCycle', 'DirectorySet.conf')] : [];
  return { python: python ?? '', docs, root, writes, pythonPath: env[`SCLAW_CODEGEN_${name}_PYTHONPATH`], problem };
}
