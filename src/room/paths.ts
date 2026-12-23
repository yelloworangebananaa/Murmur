// The shared folder's rules: which paths a room may share, and the one way to write a file into it. Folder sync, the hub,
// live typing and the file tools all ask here, so a file one of them refuses is refused by all.
import { chmodSync, lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { denied, newId, safeRelPath } from '../shared.ts';
import { KINDS } from './kinds.ts';

export const MAX_FILE = 2 << 20;

// Never shared, whoever asks: git internals, Overprint's own state, agent settings (see kinds.ts) and secrets.
// Case-folded and trailing dots/spaces dropped: on macOS/Windows ".GIT" or ".git." is the same folder as ".git".
const BLOCKED = new Set(['.git', 'git~1', '.overprint', '.murmur', ...Object.values(KINDS).flatMap(k => k.settings)]);
export const blockedPath = (p: string) => {
  const parts = p.split('/').map(x => x.toLowerCase().replace(/[. ]+$/, ''));
  return parts.some(x => BLOCKED.has(x) || x.includes(':')) || denied(parts.join('/'));
};
// Not worth sharing: a computer leaves these alone, though the hub would take them.
export const SKIP = new Set(['.git', '.overprint', '.murmur', 'node_modules', '.DS_Store', 'dist', 'build', '.next', '__pycache__', '.venv', 'venv', 'target']);
// A path from anywhere, as a clean path inside the folder; null when it is not shared.
export const okPath = (p: string) => { const s = safeRelPath(p); return s && !s.split('/').some(x => SKIP.has(x)) && !blockedPath(s) ? s : null; };

const TMP = '.overprint-tmp-';
export const isTmp = (p: string) => p.includes(TMP);
// Puts a whole file in place at once, so nobody ever reads half of it, and keeps its permissions: a script stays executable.
// The caller has made sure that `abs` is inside the folder and not a link.
export function writeWhole(abs: string, data: string | Buffer) {
  mkdirSync(dirname(abs), { recursive: true });
  const mode = lstatSync(abs, { throwIfNoEntry: false })?.mode, tmp = join(dirname(abs), TMP + newId());
  try {
    writeFileSync(tmp, data, { mode: mode === undefined ? 0o666 : mode & 0o777 });
    if (mode !== undefined) chmodSync(tmp, mode & 0o777); // the umask took bits away
    // Windows refuses to rename over a file an editor holds open; write in place instead.
    try { renameSync(tmp, abs); } catch { writeFileSync(abs, data); }
  } finally { rmSync(tmp, { force: true }); }
}
