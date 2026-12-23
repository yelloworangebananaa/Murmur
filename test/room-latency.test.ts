// Short waits before a saved file is sent, and room saves that do not hold up the hub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, closeSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fsDisk } from '../src/room/sync.ts';
import { createRoomHub } from '../src/room/hub.ts';
import { connect } from '../src/room/wire.ts';
import { sha256 } from '../src/shared.ts';
import { WebSocket } from 'ws';

const tmp = () => mkdtempSync(join(tmpdir(), 'overprint-latency-')), nap = (ms: number) => new Promise(r => setTimeout(r, ms));
// Records what would be sent at the moment the watcher says so.
async function watched(files: Record<string, string>, git = false) {
  const root = tmp();
  if (git) execFileSync('git', ['init', '-q', root]);
  for (const [p, s] of Object.entries(files)) writeFileSync(join(root, p), s);
  const d = fsDisk(root, 'r'), seen: [string, string | null, number][] = [];
  d.saveKnown(new Map(Object.entries(files).map(([p, s]) => [p, sha256(Buffer.from(s))])));
  await nap(300); // events of the setup itself
  d.watch(async ps => { for (const p of await d.files(ps)) seen.push([p, d.read(p)?.toString() ?? null, performance.now()]); });
  await nap(100);
  seen.length = 0;
  return { root, d, seen, at: (p: string) => join(root, p), of: (p: string) => seen.filter(x => x[0] === p).map(x => x[1]) };
}

test('watch: a finished save of a shared file is reported long before the general wait', async () => {
  const w = await watched({ 'a.js': 'one\n' });
  try {
    const took: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t = performance.now();
      if (i % 2) { writeFileSync(w.at('.save~'), `edit ${i}\n`); renameSync(w.at('.save~'), w.at('a.js')); } else writeFileSync(w.at('a.js'), `edit ${i}\n`);
      while (w.of('a.js').at(-1) !== `edit ${i}\n`) { assert.ok(performance.now() - t < 5000, 'never reported'); await nap(2); }
      took.push(performance.now() - t);
      await nap(100);
    }
    assert.ok(took.sort((a, b) => a - b)[2] < 150, `median ${took[2]} ms`);
  } finally { w.d.close(); }
});

test('watch: a file still being written is not reported before it is whole', async () => {
  const w = await watched({ 'blocks.txt': 'x\n', 'lines.txt': 'x\n', 'moved.txt': 'x\n' });
  try {
    const whole = 'b'.repeat(4096 * 3) + 'end\n';
    const f = openSync(w.at('blocks.txt'), 'w'); // truncated, then whole blocks with pauses, the rest at the end
    await nap(60);
    for (let i = 0; i < 3; i++) { writeSync(f, whole.slice(i * 4096, (i + 1) * 4096)); await nap(60); }
    writeSync(f, whole.slice(4096 * 3)); closeSync(f);
    writeFileSync(w.at('lines.txt'), '');
    for (let i = 0; i < 40; i++) { appendFileSync(w.at('lines.txt'), `line ${i}\n`); await nap(4); }
    renameSync(w.at('moved.txt'), w.at('moved.txt.bak')); await nap(60); writeFileSync(w.at('moved.txt'), 'saved\n'); rmSync(w.at('moved.txt.bak'));
    await nap(600);
    assert.ok(w.of('blocks.txt').length && w.of('blocks.txt').every(s => s === whole), JSON.stringify(w.of('blocks.txt').map(s => s?.length)));
    assert.ok(w.of('lines.txt').every(s => s!.endsWith('line 39\n')), JSON.stringify(w.of('lines.txt')));
    assert.ok(!w.of('moved.txt').includes(null), 'a save that moves the old file away is not a delete');
    assert.equal(w.of('moved.txt').at(-1), 'saved\n');
  } finally { w.d.close(); }
});

test('watch: .gitignore still decides, also when it is written just after a new file or changes later', async () => {
  const w = await watched({ 'a.js': 'one\n', 'data.txt': 'one\n' }, true);
  try {
    writeFileSync(w.at('private.log'), 'mine\n'); await nap(80); writeFileSync(w.at('.gitignore'), '*.log\n');
    writeFileSync(w.at('data.txt'), 'two\n');
    await nap(600);
    assert.deepEqual(w.of('private.log'), []);
    assert.equal(w.of('data.txt').at(-1), 'two\n');
    writeFileSync(w.at('.gitignore'), '*.log\ndata.txt\n'); await nap(600);
    w.seen.length = 0;
    writeFileSync(w.at('data.txt'), 'three\n'); writeFileSync(w.at('a.js'), 'two\n'); await nap(600);
    assert.deepEqual(w.of('data.txt'), []);
    assert.equal(w.of('a.js').at(-1), 'two\n');
  } finally { w.d.close(); }
});

test('hub: a big room is saved whole while messages go on, and closing during a save keeps the newest state', async () => {
  const dataDir = tmp(), rooms = join(dataDir, 'rooms');
  const hub = await createRoomHub({ dataDir, port: 0, host: '127.0.0.1' }), { id, key } = hub.createRoom('big');
  const c = await connect(new WebSocket(`ws://127.0.0.1:${hub.port}/ws`), id, key, { peerId: 'peer-one', name: 'ana', folder: '' });
  assert.ok(c && 'ch' in c);
  const saved = () => JSON.parse(readFileSync(join(rooms, `${id}.json`), 'utf8'));
  const put = (path: string, s: string) => c.ch.send({ t: 'file', path, b64: Buffer.from(s).toString('base64') });
  for (let i = 0; i < 40; i++) put(`f${i}.txt`, String(i).repeat(200_000));
  for (const end = Date.now() + 10_000; ; await nap(20)) { try { if (Object.keys(saved().files).length === 40) break; } catch {} assert.ok(Date.now() < end, 'not saved'); }
  assert.equal(Buffer.from(saved().files['f7.txt'].b64, 'base64').toString(), '7'.repeat(200_000));
  assert.equal(saved().key, key);
  put('last.txt', 'newest'); await nap(505); put('last2.txt', 'newer still'); await nap(5); // the save of last.txt is under way or about to be
  await hub.close();
  assert.deepEqual(['last.txt', 'last2.txt'].map(p => Buffer.from(saved().files[p].b64, 'base64').toString()), ['newest', 'newer still']);
  assert.deepEqual(readdirSync(rooms), [`${id}.json`]); // nothing half-written stays behind
  const again = await createRoomHub({ dataDir, port: 0, host: '127.0.0.1' });
  await again.close();
});
