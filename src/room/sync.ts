// Live folder sync, this computer's side. Owns `known` (path -> hash both we and the hub agree on; a disk hash that
// differs from it is a local edit) and decides, per path, between what the room has, what is on disk and what we last
// agreed on. Disk access goes through a Disk adapter: fsDisk() for a real folder, memDisk() for tests.
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, lstatSync, readdirSync, renameSync, rmSync, realpathSync, watch } from 'node:fs';
import { basename, join, dirname, resolve, sep } from 'node:path';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { newId, sha256, safeRelPath } from '../shared.ts';
import { blockedPath, MAX_FILE } from './room.ts';
import type { HubMsg, PeerMsg, UiMsg } from './wire.ts';

const parent = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf('/')));
const SKIP = new Set(['.git', '.overprint', '.murmur', 'node_modules', '.DS_Store', 'dist', 'build', '.next', '__pycache__', '.venv', 'venv', 'target']);
export const okPath = (p: string) => { const s = safeRelPath(p); return s && !s.split('/').some(x => SKIP.has(x)) && !blockedPath(s) ? s : null; };

// A changed file is sent once it has been left alone for a while: SETTLE_MS in general, QUICK_MS for a finished-looking save.
const SETTLE_MS = 200, QUICK_MS = 20, QUICK_MAX = 64;

export type Disk = {
  read(p: string): Buffer | null; // regular file inside the folder, <= MAX_FILE; else null
  has(p: string): boolean; // the file is there, also when read() refuses it or .gitignore hides it, or when the system will not say
  write(p: string, buf: Buffer | null): boolean; // null deletes; false when it cannot be written here
  files(under?: string[]): Promise<string[]>; // syncable files (whole folder, or these paths with folders expanded)
  known(): Map<string, string>;
  saveKnown(k: Map<string, string>): void;
};
type Remote = Map<string, { hash: string; b64: string }>;

export function folderSync(disk: Disk, o: { send(m: Extract<PeerMsg, { t: 'file' }>): void; emit(m: UiMsg): void; who(): { agent?: string; name?: string; color: string } }) {
  const known = disk.known();
  let online = false, snapshot: Remote | null = null, late: string[] = []; // late: changed on disk while the snapshot was being settled
  const settled = () => { disk.saveKnown(known); o.emit({ t: 'files', paths: [...known.keys()] }); };

  function push(p: string, buf: Buffer | null) {
    if (!online) return; // offline edits stay "unknown" and are pushed by reconcile() on reconnect
    if (buf === null) { if (known.has(p) && !disk.has(p)) { o.send({ t: 'file', path: p, deleted: true }); known.delete(p); settled(); } return; }
    const hash = sha256(buf);
    if (known.get(p) === hash) return;
    const isNew = !known.has(p), w = o.who();
    o.send({ t: 'file', path: p, b64: buf.toString('base64'), hash, base: known.get(p), agent: w.agent });
    known.set(p, hash); disk.saveKnown(known);
    if (isNew) o.emit({ t: 'files', paths: [...known.keys()] });
    o.emit({ t: 'file', path: p, by: w.agent ?? w.name, color: w.color });
  }

  // After (re)connecting: settle every path. Decision table (r = room hash, d = disk hash, k = known hash):
  function reconcile(remote: Remote, local: Set<string>) {
    for (const p of new Set([...remote.keys(), ...local, ...known.keys()])) {
      const r = remote.get(p), buf = local.has(p) ? disk.read(p) : null, d = buf && sha256(buf), k = known.get(p);
      if (!buf && disk.has(p)) { if (!r) known.delete(p); } // here, but now ignored or too large: not shared any more, and not deleted for the others
      else if (r && d === r.hash) known.set(p, r.hash); // same everywhere
      else if (r && (k === undefined || d === k)) { if (buf && d !== k) disk.write(p, null); if (disk.write(p, Buffer.from(r.b64, 'base64'))) known.set(p, r.hash); else known.delete(p); } // room changed it, or new to us: take it (a different file of ours goes to the trash first). Not written: not known, or its absence would count as our delete
      // Edited or deleted here while offline: send it (the hub merges against k).
      // ponytail: an offline delete wins over a teammate's edit made meanwhile (r != k); restore r instead if that bites.
      else if (r) push(p, buf);
      else if (buf && d === k) { disk.write(p, null); known.delete(p); } // room deleted it, untouched here: delete
      else if (buf) { known.delete(p); push(p, buf); } // new here, or edited here after the room deleted it: send
      else known.delete(p);
    }
    settled();
  }

  // Files (or folders) changed on disk.
  async function local(paths: string[]) {
    if (snapshot) late.push(...paths);
    for (const p of await disk.files(paths)) push(p, disk.read(p));
  }

  return {
    paths: () => [...known.keys()], local,
    // A file message from the hub. Until reconcile() has run, everything goes into the snapshot, later edits included.
    remote(m: Extract<HubMsg, { t: 'file' }>): void | Promise<void> {
      const p = okPath(m.path);
      if (!p) return;
      if (snapshot) return void (m.deleted ? snapshot.delete(p) : snapshot.set(p, { hash: m.hash!, b64: m.b64! }));
      const buf = disk.read(p), d = buf && sha256(buf), k = known.get(p), had = known.has(p);
      if (!buf && disk.has(p)) return; // too large or unreadable here: writing would destroy the only copy
      if (d && d !== k && d !== m.hash) return local([p]); // unsent local edit: send it, the hub merges both. A file .gitignore hides stays here as it is
      if (!disk.write(p, m.deleted ? null : Buffer.from(m.b64!, 'base64'))) return;
      if (m.deleted) known.delete(p); else known.set(p, m.hash!);
      if (had === !m.deleted) disk.saveKnown(known); else settled(); // the page needs the list of paths only when it changed
      o.emit({ t: 'file', path: p, by: m.by, color: m.color, deleted: !!m.deleted });
    },
    welcome() { snapshot = new Map(); late = []; },
    // Listing the files takes a moment. What the room or this disk changes meanwhile must not meet a half-settled `known`,
    // so nothing is sent or written before the list is there; the rest then happens in one go.
    async synced() {
      const s = snapshot;
      if (!s) return;
      const files = new Set(await disk.files());
      if (snapshot !== s) return; // disconnected meanwhile
      snapshot = null; online = true;
      reconcile(s, files);
      await local(late.splice(0)); // e.g. files created after the list was made
    },
    offline() { online = false; snapshot = null; },
  };
}

// ---------------- adapters ----------------
// A real folder. Watches it and reports changed paths (debounced); keeps `known` in .overprint/known.json.
// `known` belongs to one room: read in another room it would say that everything the new room lacks was deleted there.
// `tell` gets a message for the person at this computer.
export function fsDisk(folder: string, room: string, tell: (text: string) => void = () => {}) {
  const root = resolve(folder);
  mkdirSync(root, { recursive: true });
  // Overprint was called Murmur until 1.0; its notes about this folder keep their value.
  if (existsSync(join(root, '.murmur')) && !existsSync(join(root, '.overprint'))) try { renameSync(join(root, '.murmur'), join(root, '.overprint')); } catch {}
  const rootReal = realpathSync(root), knownFile = join(root, '.overprint', 'known.json');
  let known = new Map<string, string>(), knownT: NodeJS.Timeout | undefined, flushT: NodeJS.Timeout | undefined, watcher: ReturnType<typeof watch> | null = null;
  try { const k = JSON.parse(readFileSync(knownFile, 'utf8')); if (k.room === room) known = new Map(Object.entries(k.files)); } catch {}
  const writeKnown = () => { clearTimeout(knownT); knownT = undefined; try { mkdirSync(dirname(knownFile), { recursive: true }); writeFileSync(knownFile, JSON.stringify({ room, files: Object.fromEntries(known) })); } catch {} };
  try {
    const ex = join(root, '.git', 'info', 'exclude');
    if (statSync(join(root, '.git')).isDirectory() && !(existsSync(ex) && readFileSync(ex, 'utf8').split('\n').includes('.overprint/'))) { mkdirSync(dirname(ex), { recursive: true }); writeFileSync(ex, (existsSync(ex) ? readFileSync(ex, 'utf8') : '') + '\n.overprint/\n'); }
  } catch {}
  // Paths git said are not ignored, so that saving a file again does not start git again. Forgotten when a .gitignore or
  // anything in .git changes. ponytail: a change to the person's global ignore file is noticed at the next connection.
  let shared = new Set<string>();
  // One question to git about paths in one repository: which of them are not ignored? null when it cannot say.
  const ask = (repo: string, paths: string[], ...more: string[]) => new Promise<{ ok: string[] | null; why: string }>(res => {
    // Started outside the project: Windows also looks for programs in the current folder, and a friend could put a git.exe there.
    const c = execFile('git', ['-C', join(root, repo), 'check-ignore', '--stdin', '-z', '-v', '-n', ...more], { cwd: homedir(), env: { ...process.env, LC_ALL: 'C' }, maxBuffer: 64 << 20 }, (e, so, se) => {
      // -v -n answers for every path with source, line, pattern and path, so an answer that broke off is never taken for "not ignored".
      const f = String(so).split('\0'), whole = f.length === paths.length * 4 + 1;
      res({ ok: whole ? paths.filter((_, i) => !f[i * 4 + 2] || f[i * 4 + 2].startsWith('!')) : null, why: (e as any)?.code === 'ENOENT' ? '' : String(se).trim() || 'no answer' });
    });
    c.stdin!.on('error', () => {});
    c.stdin!.end(paths.join('\0') + '\0');
  });
  let told = false;
  async function inRepo(repo: string, paths: string[], ...more: string[]): Promise<string[]> {
    if (!paths.length) return [];
    const { ok, why } = await ask(repo, paths, ...more);
    if (ok) return ok;
    // A submodule that was never set up here has no .git of its own, yet git refuses paths in it. Only the patterns can decide those.
    const sub = /is in submodule '(.+)'/.exec(why)?.[1], inSub = (p: string) => p.startsWith(`${sub}/`);
    if (sub && !more.length && paths.some(inSub)) return [...await inRepo(repo, paths.filter(p => !inSub(p))), ...await inRepo(repo, paths.filter(inSub), '--no-index')];
    // Without an answer nothing new is shared. What the room already has goes on as before.
    const had = new Set(known.keys());
    for (const k of known.keys()) for (let d = parent(k); d && !had.has(d); d = parent(d)) had.add(d);
    const old = paths.filter(p => had.has(repo ? `${repo}/${p}` : p));
    if (old.length < paths.length && !told) {
      told = true;
      tell(`New files in this project are not shared, because Git could not say which ones your .gitignore keeps private. ${why ? `Git said: ${why.split('\n')[0].slice(0, 300)} Fix that` : 'Install Git (https://git-scm.com)'}, then quit Overprint and open the room again. Files that are already shared keep working.`);
    }
    return old;
  }
  // The opened folder may be a part of a repository, whose .gitignore then counts here too. Not when that repository ignores
  // the whole folder: a home folder kept in git with "ignore everything" says nothing about the projects in it.
  let outer: Promise<boolean> | undefined;
  const inOuter = () => outer ??= (async () => {
    let d = dirname(rootReal);
    while (!existsSync(join(d, '.git'))) { if (d === dirname(d)) return false; d = dirname(d); }
    const { ok } = await ask('', ['.']);
    return !ok || ok.length > 0;
  })();
  // The one check of what may leave this computer: drops the paths .gitignore excludes. In a git repository only.
  // Every file is judged by the nearest repository around it (a submodule is one of its own), and that one's folder by the next.
  async function unignored(paths: string[]): Promise<string[]> {
    const now = shared, top = existsSync(join(root, '.git')) || await inOuter() ? '' : null, repos = new Map<string, string | null | undefined>([['', top]]); // folder -> its repository; null: none, undefined: behind a link
    const repoOf = (d: string): string | null | undefined => {
      if (repos.has(d)) return repos.get(d);
      let r: string | null | undefined = repoOf(parent(d));
      if (r !== undefined) try { if (lstatSync(join(root, d)).isSymbolicLink()) r = undefined; } catch {}
      if (r !== undefined && existsSync(join(root, d, '.git'))) r = d;
      repos.set(d, r);
      return r;
    };
    const groups = new Map<string, string[]>(), ok = new Set<string>();
    for (const p of paths) {
      if (now.has(p)) { ok.add(p); continue; }
      const r = repoOf(parent(p));
      if (r === null) ok.add(p); else if (r !== undefined) groups.get(r)?.push(p) ?? groups.set(r, [p]);
    }
    const inner = [...groups.keys()].filter(Boolean), open = new Set(inner.length ? await unignored(inner) : []);
    await Promise.all([...groups].map(async ([r, ps]) => {
      if (r && !open.has(r)) return;
      for (const p of await inRepo(r, ps.map(p => r ? p.slice(r.length + 1) : p))) { const full = r ? `${r}/${p}` : p; ok.add(full); now.add(full); } // `now`: an answer from before a change is not kept
    }));
    return paths.filter(p => ok.has(p));
  }
  function walk(d = '', out: string[] = []) {
    let list;
    try { list = readdirSync(join(root, d), { withFileTypes: true }); } catch (e) { if (!d) throw e; return out; } // a folder this person may not open is left alone
    for (const e of list) {
      if (SKIP.has(e.name)) continue;
      const p = d ? `${d}/${e.name}` : e.name;
      if (e.isDirectory()) walk(p, out); else if (e.isFile() && okPath(p)) out.push(p);
    }
    return out;
  }
  // Never write through a symlink or outside the folder.
  function inside(abs: string) {
    let d = dirname(abs);
    while (!existsSync(d)) d = dirname(d);
    const r = realpathSync(d);
    return (r === rootReal || r.startsWith(rootReal + sep)) && !(existsSync(abs) && lstatSync(abs).isSymbolicLink());
  }
  return {
    root,
    // Regular files under the folder only: a symlinked parent folder must not leak files from elsewhere on disk.
    read(p: string) {
      try { const a = join(root, p), st = lstatSync(a); return st.isFile() && st.size <= MAX_FILE && realpathSync(a).startsWith(rootReal + sep) ? readFileSync(a) : null; } catch { return null; }
    },
    has(p: string) { try { return lstatSync(join(root, p)).isFile(); } catch (e: any) { return e.code !== 'ENOENT' && e.code !== 'ENOTDIR'; } }, // no access is not the same as deleted
    // False when the file cannot be written here (e.g. a name Windows forbids); the room copy is kept and we retry on the next change.
    write(p: string, buf: Buffer | null) {
      const abs = join(root, p);
      try {
        if (!inside(abs)) return false;
        if (buf === null) { // what the room takes away stays on this computer, newest copy per path
          for (const name of [p, `${newId()}-${basename(p)}`]) { // the second when an old "a" is in the way of "a/b"
            const kept = join(root, '.overprint', 'trash', name);
            try { mkdirSync(dirname(kept), { recursive: true }); renameSync(abs, kept); return true; } catch {}
          }
          return !existsSync(abs);
        }
        mkdirSync(dirname(abs), { recursive: true });
        const tmp = join(dirname(abs), `.overprint-tmp-${newId()}`);
        writeFileSync(tmp, buf);
        // Windows refuses to rename over a file an editor holds open; write in place instead.
        try { renameSync(tmp, abs); } catch { writeFileSync(abs, buf); rmSync(tmp, { force: true }); }
        return true;
      } catch { return false; }
    },
    async files(under?: string[]) {
      if (!under) { shared = new Set(); outer = undefined; return unignored(walk()); }
      const out: string[] = [];
      for (const p of under) {
        try { if (statSync(join(root, p)).isDirectory()) { out.push(...walk(p)); continue; } } catch {}
        out.push(p);
        // A folder that was moved away reports only itself; push() checks that each file is really gone.
        if (!known.has(p) && !existsSync(join(root, p)) && existsSync(root)) out.push(...[...known.keys()].filter(x => x.startsWith(`${p}/`)));
      }
      return unignored(out);
    },
    // May this path be shown to the room? Answers at once when git was asked before.
    shares: (p: string): boolean | Promise<boolean> => shared.has(p) || unignored([p]).then(ok => ok.length > 0),
    known: () => known,
    saveKnown(k: Map<string, string>) { known = k; clearTimeout(knownT); knownT = setTimeout(writeKnown, 300); },
    watch(cb: (paths: string[]) => void) {
      const waiting = new Map<string, { last: number; since: number; stamp: string; quick: boolean; slow: boolean }>();
      // What a path looks like now, and whether it looks like a finished save. New files wait, because the .gitignore that
      // hides them may be written just after them. A missing file waits, because editors move files away while they save.
      // An empty file was just truncated. Programs that write in pieces flush whole blocks, so a size that is a multiple
      // of a block may be the first part of a longer file.
      const glance = (p: string) => {
        try { const st = lstatSync(join(root, p)); return { stamp: `${st.ino}:${st.size}:${st.mtimeMs}`, quick: known.has(p) && st.isFile() && st.size % 4096 > 0 }; } catch { return { stamp: '', quick: false }; }
      };
      const look = () => {
        const now = performance.now(), ready: string[] = [], few = waiting.size <= QUICK_MAX;
        for (const [p, e] of waiting) {
          if (few) { // some systems report a write only when the file is closed, so look at the file as well
            const g = glance(p);
            if (g.stamp !== e.stamp) { e.slow ||= e.quick; e.last = e.since = now; Object.assign(e, g); } // still being written: no shortcut
          }
          if (now - e.last >= SETTLE_MS || (few && e.quick && !e.slow && now - e.since >= QUICK_MS)) { waiting.delete(p); ready.push(p); }
        }
        flushT = waiting.size ? setTimeout(look, QUICK_MS / 2) : undefined;
        if (ready.length) cb(ready);
      };
      watcher = watch(root, { recursive: true }, (_e, f) => {
        const rel = f ? String(f).split(sep).join('/') : '';
        if (!rel || rel.split('/').includes('.git') || basename(rel) === '.gitignore') shared = new Set();
        const p = okPath(rel);
        if (!p || p.includes('.overprint-tmp-')) return;
        const now = performance.now(), e = waiting.get(p);
        if (e) e.last = now; else waiting.set(p, { last: now, since: now, ...glance(p), slow: false });
        flushT ??= setTimeout(look, QUICK_MS / 2);
      });
      watcher.on('error', () => {});
    },
    close() { watcher?.close(); clearTimeout(flushT); if (knownT || known.size) writeKnown(); },
  };
}

// In memory, for tests: path -> contents. Same filtering as the real folder minus .gitignore.
export function memDisk(init: Record<string, string> = {}, known: Record<string, string> = {}) {
  const files = new Map(Object.entries(init).map(([p, s]) => [p, Buffer.from(s)]));
  let k = new Map(Object.entries(known));
  return {
    read: (p: string) => files.get(p) ?? null, has: (p: string) => files.has(p),
    write(p: string, buf: Buffer | null) { if (buf) files.set(p, buf); else files.delete(p); return true; },
    async files(under?: string[]) {
      const all = [...files.keys()].filter(p => okPath(p));
      return under ? under.flatMap(p => files.has(p) ? [p] : all.some(x => x.startsWith(p + '/')) ? all.filter(x => x.startsWith(p + '/')) : [p]) : all;
    },
    known: () => new Map(k),
    saveKnown(m: Map<string, string>) { k = new Map(m); },
  };
}
