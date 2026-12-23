// Latency of a real room: a host (its hub runs in the same process, as in the app) and a friend, each a program of its
// own with a real folder, joined by a real encrypted socket.   node bench/room.mjs [rounds] [files] [megabytes]
import { fork, execFileSync } from 'node:child_process';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createPeer } from '../src/room/peer.ts';
import { merge3 } from '../src/room/room.ts';

if (process.argv[2] === 'peer') { // one person's computer, driven over IPC
  const p = await createPeer({ home: process.argv[3], port: 0, hubPort: 0, hubHost: '127.0.0.1', publicHost: '127.0.0.1' });
  const lag = monitorEventLoopDelay({ resolution: 1 });
  lag.enable();
  process.on('message', async ([id, what, arg]) => {
    const r = what === 'lag' ? { max: lag.max / 1e6 } : what === 'state' ? { on: p.state().room?.connected, files: p.state().files.length, invite: p.state().room?.invite } : await p.api[what](arg);
    if (what === 'lag') lag.reset();
    process.send([id, r]);
  });
  process.send(['up']);
} else {
  const [rounds, files, mb] = [Number(process.argv[2]) || 40, Number(process.argv[3]) || 3000, Number(process.argv[4]) || 50];
  const top = mkdtempSync(join(tmpdir(), 'overprint-bench-')), nap = ms => new Promise(r => setTimeout(r, ms)), kids = [];
  const at = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * q))].toFixed(1); };
  const say = (what, xs) => console.log(`${what.padEnd(46)} p50 ${at(xs, 0.5).padStart(8)} ms   p95 ${at(xs, 0.95).padStart(8)} ms   n=${xs.length}`);
  const computer = async name => {
    const c = fork(fileURLToPath(import.meta.url), ['peer', join(top, name)]), wait = new Map(); let n = 0;
    kids.push(c);
    await new Promise(r => c.on('message', ([id, v]) => id === 'up' ? r() : (wait.get(id)?.(v), wait.delete(id))));
    return (what, arg) => new Promise(r => { wait.set(++n, r); c.send([n, what, arg]); });
  };
  const until = async f => { while (!(await f())) await nap(1); };
  const write = (dir, p, s) => { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), s); };
  const has = (dir, p, s) => { try { return readFileSync(join(dir, p), 'utf8') === s; } catch { return false; } };

  async function room(label, git, count, bytes) {
    const a = join(top, `${label}-a`), b = join(top, `${label}-b`), host = await computer(`${label}-host`), friend = await computer(`${label}-friend`);
    mkdirSync(a); mkdirSync(b);
    if (git) { for (const d of [a, b]) execFileSync('git', ['init', '-q', d]); write(a, '.gitignore', '*.log\n'); }
    const line = `export const value = ${'x'.repeat(40)};\n`;
    for (let i = 0; i < count; i++) write(a, `src/${i % 50}/f${i}.js`, `// ${i}\n` + line.repeat(Math.max(1, Math.round(bytes / count / line.length))));
    let t = performance.now();
    await host('create', { name: 'host', room: label, folder: a });
    await until(async () => { const s = await host('state'); return s.on && s.files >= count; });
    const opened = performance.now() - t;
    await nap(1500); // let the first save finish
    await host('lag');
    t = performance.now();
    await friend('join', { name: 'friend', link: (await host('state')).invite, folder: b });
    await until(async () => (await friend('state')).files >= count);
    if (count > 100) { say(`${label}: host opens ${count} files`, [opened]); say(`${label}: friend joins, all files on disk`, [performance.now() - t]); say(`${label}: host frozen longest while they join`, [(await host('lag')).max]); }
    await nap(1500);
    write(a, 'src/0/edited.js', 'first\n'); await until(() => has(b, 'src/0/edited.js', 'first\n')); await nap(500); // a new file waits longer, measured below
    const back = async (from, to, atomic) => {
      const xs = [];
      for (let i = 0; i < rounds; i++) {
        const s = `edit ${i} ${label} ${atomic}\n` + line.repeat(20), p = 'src/0/edited.js';
        const t = performance.now();
        if (atomic) { write(from, '.tmp-save~', s); renameSync(join(from, '.tmp-save~'), join(from, p)); } else write(from, p, s);
        await until(() => has(to, p, s));
        xs.push(performance.now() - t);
        await nap(120 + Math.random() * 80);
      }
      return xs;
    };
    if (count > 100) {
      await host('lag');
      write(a, 'src/0/one.js', 'one more\n'); await until(() => has(b, 'src/0/one.js', 'one more\n')); await nap(2500);
      say(`${label}: host frozen longest around a save`, [(await host('lag')).max]);
      t = performance.now(); // like switching a branch
      for (let i = 0; i < 500; i++) write(a, `src/${i % 50}/f${i}.js`, `changed ${i}\n` + line.repeat(20));
      for (let i = 0; i < 500; i++) await until(() => has(b, `src/${i % 50}/f${i}.js`, `changed ${i}\n` + line.repeat(20)));
      say(`${label}: 500 files change at once, all at friend`, [performance.now() - t]);
    } else {
      say(`${label}: save on host, on disk at friend`, await back(a, b, false));
      say(`${label}: save at friend, on disk on host`, await back(b, a, false));
      say(`${label}: atomic save (temp file, rename)`, await back(a, b, true));
      const fresh = [];
      for (let i = 0; i < Math.min(rounds, 10); i++) { const t = performance.now(); write(a, `src/new${i}.js`, line); await until(() => has(b, `src/new${i}.js`, line)); fresh.push(performance.now() - t); }
      say(`${label}: new file on host, on disk at friend`, fresh);
    }
  }
  await room('plain', false, 30, 60_000);
  await room('git', true, 30, 60_000);
  await room('large', true, files, mb * 1e6);
  for (const k of kids) k.kill();

  // Two people edit one file at the same moment: every 40th line on one side, other lines (and some of the same) on the other.
  for (const n of [200, 5000, 38_000]) {
    const base = Array.from({ length: n }, (_, i) => i % 7 === 3 ? '}\n' : i % 5 === 2 ? '\n' : `  const row${i % 900} = compute(${i}, "value ${i}");\n`);
    const buf = (k, off, who) => Buffer.from(base.map((l, i) => i % k === off ? `  ${who} changed ${i}\n` : l).join(''));
    const cur = buf(40, 5, 'ana'), b = Buffer.from(base.join('')), inc = buf(60, 5, 'ben'), xs = [];
    for (let i = 0; i < (n > 10_000 ? 7 : 30); i++) { const t = performance.now(); merge3(cur, b, inc); xs.push(performance.now() - t); }
    say(`merge ${n} lines, ${(b.length / 1024).toFixed(0)} KB`, xs);
  }
  rmSync(top, { recursive: true, force: true, maxRetries: 5 });
}
