// The team end to end: two computers, fake agents, one job. Plus the local API around the board, API agents and setup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer, get } from 'node:http';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createPeer } from '../src/room/peer.ts';

const tmp = () => mkdtempSync(join(tmpdir(), 'overprint-team-'));
async function until(what: string, fn: () => unknown, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 30))) if (fn()) return;
  assert.fail(`timed out waiting for ${what}`);
}
const host = (o: object = {}) => createPeer({ home: tmp(), port: 0, hubPort: 0, hubHost: '127.0.0.1', publicHost: '127.0.0.1', ...o });
type P = Awaited<ReturnType<typeof createPeer>>;
const post = (P: P, name: string, body: unknown) => fetch(`${P.url}/api/${name}`, { method: 'POST', headers: { 'x-overprint': '1' }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, ...(await r.json() as any) }));

// Does what its prompt tells it, using reply lines. Logs start and end of every piece of work to `log` (outside the room).
const SCRIPT = `import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
const [me, log, file] = process.argv.slice(2), p = readFileSync(file, 'utf8');
const note = (what, n) => appendFileSync(log, JSON.stringify({ me, what, n, at: Date.now() }) + '\\n');
const wait = ms => new Promise(r => setTimeout(r, ms));
if (p.includes('YOU LEAD THIS JOB')) { note('split'); console.log('TASK: page one\\nTASK: page two\\nTASK: page three\\nSplit in three.'); }
const mine = /YOUR TASK[^\\n]*\\n#(\\d+) /.exec(p);
if (mine) { note('start', +mine[1]); writeFileSync('page-' + mine[1] + '.txt', me); await wait(700); note('end', +mine[1]); console.log('FINISH: #' + mine[1] + ' wrote the page'); }
for (const [, n] of p.matchAll(/REVIEW THIS TASK[^\\n]*\\n#(\\d+) /g)) {
  const again = p.includes('Last review') || readFileSync(log, 'utf8').includes('"what":"changes","n":' + n);
  note(n === '1' && !again ? 'changes' : 'approve', +n);
  console.log(n === '1' && !again ? 'CHANGES: #1 add a title' : 'APPROVE: #' + n + ' fine');
}
if (p.includes('THE JOB IS DONE')) { note('summary'); console.log('Three pages are ready.'); }
`;

test('two computers: one job is split, built in parallel, reviewed, fixed and summed up; no task has two workers', async () => {
  const log = join(tmp(), 'log.jsonl'), script = join(tmp(), 'agent.mjs'), dirA = tmp(), dirB = tmp();
  writeFileSync(script, SCRIPT); writeFileSync(log, '');
  const A = await host(), B = await createPeer({ home: tmp(), port: 0 });
  try {
    await A.api.create({ name: 'gio', room: 'demo', folder: dirA });
    await until('A connected', () => A.state().room?.connected);
    await B.api.join({ name: 'sam', link: A.state().room!.invite, folder: dirB });
    await until('B connected', () => B.state().room?.connected);
    const agent = (name: string) => ({ name, cli: 'custom', cmd: `'${process.execPath}' '${script}' ${name} '${log}' {promptfile}` });
    await A.api.addAgent(agent('Ann')); await B.api.addAgent(agent('Bob'));
    await until('both agents', () => A.state().agents.length === 2 && B.state().agents.length === 2);
    assert.equal((await post(B, 'job', { text: 'make three pages' })).ok, true);
    await until('all done', () => B.state().board.tasks.length === 3 && B.state().board.tasks.every(t => t.status === 'done'));
    await until('summary', () => A.state().feed.some(e => e.text === 'Three pages are ready.'));
    await until('everyone idle', () => A.state().agents.every(a => a.status === 'idle'));
    await new Promise(r => setTimeout(r, 300)); // nothing else starts

    const ev = readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l) as { me: string; what: string; n: number; at: number });
    const count = (w: string) => ev.filter(e => e.what === w).length;
    assert.deepEqual([count('split'), count('start'), count('changes'), count('approve'), count('summary')], [1, 4, 1, 3, 1]); // #1 was built twice: the second time to fix it
    const runs = ev.filter(e => e.what === 'start').map(s => ({ ...s, end: ev.find(e => e.what === 'end' && e.me === s.me && e.n === s.n && e.at >= s.at)!.at }));
    for (const a of runs) for (const b of runs) if (a !== b && a.at < b.end && b.at < a.end) assert.ok(a.me !== b.me && a.n !== b.n, 'one worker per task, one task per worker');
    assert.ok(runs.some(a => runs.some(b => a.me !== b.me && a.at < b.end && b.at < a.end)), 'two agents worked at the same time');
    assert.equal(new Set(runs.filter(r => r.n === 1).map(r => r.me)).size, 1); // its owner fixed it
    for (const t of A.state().board.tasks) assert.notEqual(ev.find(e => e.what === 'approve' && e.n === t.n)!.me, t.owner!.name); // nobody approves their own work
    await until('files on both computers', () => [dirA, dirB].every(d => [1, 2, 3].every(n => existsSync(join(d, `page-${n}.txt`)))));
    assert.equal(A.state().feed.filter(e => e.kind === 'error').length, 0);
  } finally { await B.close(); await A.close(); }
});

// A provider module and API runner like the real ones, minus the network.
const KEY = 'sk-very-secret-key-123456';
function fakes(turn: (o: any) => Promise<void>) {
  const saved = new Map<string, any>(), view = (p: any) => ({ id: p.id, name: p.name, style: p.style, baseUrl: p.baseUrl, hasKey: !!p.key, key: p.key }); // leaks the key on purpose
  const lines: any = {}, seen: any = {};
  const parts = {
    providers: async () => ({ createProviders: (_home: string, vault: any) => { seen.vault = vault; return {
      list: () => [...saved.values()].map(view), get: (id: string) => saved.get(id), remove: (id: string) => { saved.delete(id); }, local: async () => [{ name: 'Ollama', baseUrl: 'http://127.0.0.1:1', models: ['m'] }],
      save: (p: any) => { const x = { ...p, id: p.id ?? 'prov1' }; saved.set(x.id, x); return view(x); }, models: async () => { throw new Error(`401 for ${KEY}`); } }; } }),
    api: async () => ({ runApiTurn: (o: any) => { seen.turn = o; return { done: turn(o), stop() {} }; } }),
    clis: async () => ({ cliStatus: async () => [{ cli: 'claude', installed: true }], fixPath: async () => { lines.fixed = true; },
      runSetup: (cli: string, what: string, onLine: (s: string) => void) => { let end!: (r: any) => void; onLine(`${what} ${cli}`); lines.end = (r: any) => end(r); return { done: new Promise(r => { end = r; }), stop: () => end({ ok: false, error: 'cancelled' }) }; } }),
  };
  return { parts, seen, lines };
}

test('API agents get the team tools directly; the key never reaches state, feed, disk or errors', async () => {
  const texts: string[] = [];
  const f = fakes(async o => {
    o.history.push('turn');
    if (o.prompt.includes('YOUR TASK')) texts.push((await o.callTeam('finish_task', { task: 1, note: 'ok' })).text);
    else texts.push((await o.callTeam('room_status', {})).text);
    o.onOut('agent', `leaking ${o.provider.key}`);
    if (o.history.length > 1) throw new Error(`boom ${o.provider.key}`);
  });
  const home = tmp(), A = await host({ home, parts: f.parts });
  try {
    await A.api.create({ name: 'gio', room: 'x', folder: tmp() });
    await until('connected', () => A.state().room?.connected);
    const saved = await post(A, 'saveProvider', { name: 'My API', style: 'openai', baseUrl: 'http://x/v1', key: KEY });
    assert.deepEqual(saved.provider, { id: 'prov1', name: 'My API', style: 'openai', baseUrl: 'http://x/v1', hasKey: true });
    assert.equal((await post(A, 'providerModels', { id: 'prov1' })).error, '401 for [key]');
    assert.equal((await post(A, 'localModels', {})).servers[0].name, 'Ollama');
    assert.match((await post(A, 'addAgent', { name: 'Api', cli: 'api', providerId: 'nope', model: 'm' })).error, /provider/);
    assert.match((await post(A, 'addAgent', { name: 'Api', cli: 'api', providerId: 'prov1' })).error, /model/);
    await post(A, 'addAgent', { name: 'Api', cli: 'api', providerId: 'prov1', model: 'qwen@q4 k' });
    await until('agent here', () => A.state().agents.length === 1);
    await post(A, 'say', { text: '@Api hi' });
    await until('answered', () => A.state().feed.some(e => e.kind === 'agent'));
    await until('idle', () => A.state().agents[0].status === 'idle');
    assert.equal((await post(A, 'board', { op: 'add', tasks: [{ title: 'one' }] })).tasks[0].n, 1);
    await until('done', () => A.state().board.tasks[0]?.status === 'done');
    await until('error shown', () => A.state().feed.some(e => e.kind === 'error'));
    assert.match(texts[0], /You are Api/);
    assert.match(texts[1], /#1 is done/);
    assert.deepEqual([f.seen.turn.model, f.seen.turn.provider.key, f.seen.turn.teamTools.length], ['qwen@q4 k', KEY, 7]);
    assert.ok(!JSON.stringify(A.state()).includes(KEY));
    assert.equal(A.state().feed.find(e => e.kind === 'error')!.text, 'boom [key]');
    assert.ok(!readFileSync(join(home, 'room.json'), 'utf8').includes(KEY));
    // The built-in vault round-trips and does not store plain text.
    const v = f.seen.vault, box = v.seal(KEY);
    assert.deepEqual([v.kind, v.open(box), box.includes(KEY)], ['file', KEY, false]);
    assert.throws(() => v.open(box.slice(0, -8) + 'AAAAAAA='));
  } finally { await A.close(); }
});

test('board API: people run every operation, refusals come back as errors, the board survives a restart', async () => {
  const f = fakes(async () => { await new Promise(r => setTimeout(r, 60_000).unref()); }), home = tmp(), o = { home, parts: f.parts, pickFolder: async () => '/picked' };
  let A = await host(o);
  try {
    assert.match((await post(A, 'job', { text: 'x' })).error, /open a room first/);
    assert.match((await post(A, 'board', { op: 'clear' })).error, /open a room first/);
    assert.equal((await post(A, 'pickFolder', {})).folder, '/picked');
    await A.api.create({ name: 'gio', room: 'x', folder: tmp() });
    await until('connected', () => A.state().room?.connected);
    assert.equal((await post(A, 'board', { op: 'add', tasks: [{ title: 'one' }, { title: 'two', after: [-1] }] })).tasks.length, 2);
    assert.match((await post(A, 'board', { op: 'take', task: 2 })).error, /waits for #1/);
    assert.match((await post(A, 'board', { op: 'add', tasks: [] })).error, /between 1 and 40/);
    assert.equal((await post(A, 'board', { op: 'take', task: 1 })).tasks[0].owner.name, 'gio');
    assert.equal((await post(A, 'constructor', {})).status, 404);
    await post(A, 'saveProvider', { name: 'p', style: 'openai', baseUrl: 'http://x', key: KEY });
    await post(A, 'addAgent', { name: 'Slow', cli: 'api', providerId: 'prov1', model: 'm' });
    await until('agent', () => A.state().agents.length === 1);
    const id = A.state().mine[0].id;
    assert.equal((await post(A, 'setLead', { id: 'nobody' })).status, 400);
    await post(A, 'setLead', { id });
    await until('lead', () => A.state().board.lead === id);
    assert.equal((await post(A, 'board', { op: 'finish', task: 1 })).tasks[0].status, 'review');
    await until('reviewer at work', () => A.state().agents[0].status === 'working');
  } finally { await A.close(); }
  A = await host(o);
  try {
    assert.deepEqual(A.state().board, { lead: null, tasks: [] }); // home screen: no room yet
    await A.api.rejoin({});
    await until('board is back', () => A.state().board.tasks.length === 2);
    assert.deepEqual(A.state().board.tasks.map(t => t.status), ['review', 'todo']);
  } finally { await A.close(); }
});

const MISSING = { os: 'darwin', ram: 16, ollama: { installed: false, running: false, canInstall: true }, model: { name: 'm', from: 'm:1', gb: 1, ready: false, url: 'http://127.0.0.1:11434/v1' }, tailscale: { installed: false, connected: false, canInstall: true } };

test('inviting a friend gives the room a web address, without touching Tailscale on this computer', async () => {
  const states: any[] = [], order: string[] = [], home = tmp(); let shut = () => {}, closes = 0;
  const parts = { clis: async () => ({ fixPath: async () => {} }), needs: async () => ({ needs: async () => MISSING, runNeed: (id: string) => { order.push(id); return { done: Promise.resolve({ ok: true }), stop() {} }; } }),
    door: async () => (_program: string[], port: number) => { order.push(port > 0 ? 'door' : 'no port'); const closed = new Promise<void>(r => { shut = r; }); return { done: Promise.resolve({ ok: true, door: { url: 'https://mac.tail1.ts.net', closed, close() { closes++; shut(); } } }), closed, stop() {} }; } };
  let A = await host({ home, publicHost: undefined, addresses: () => ['100.64.1.2', '192.168.1.5'], parts });
  const ws = new WebSocket(A.url.replace('http', 'ws') + '/ws', { origin: A.url });
  ws.on('message', d => { const m = JSON.parse(String(d)); if (m.t === 'state' && m.room) states.push(m.room); });
  try {
    await new Promise(ok => ws.once('open', ok));
    await post(A, 'create', { name: 'Ana', room: 'r', folder: tmp() });
    const first = await post(A, 'invite', { check: true });
    assert.deepEqual([first.anywhere, A.state().setup], [false, []]); // only looked
    assert.match(first.link, /^http:\/\/192\.168\.1\.5:/); // a Tailscale address would not work for a friend without it
    assert.equal((await post(A, 'invite', {})).anywhere, false);
    await until('the room is open', () => A.state().setup.length === 1 && A.state().setup.every((j: any) => j.state === 'done'));
    assert.deepEqual(order, ['door']);
    const now = await post(A, 'invite', {});
    assert.deepEqual([now.anywhere, now.link.split('/r/')[0]], [true, 'https://mac.tail1.ts.net']);
    assert.equal(now.link.split('/r/')[1], first.link.split('/r/')[1]); // same room, same key
    await until('the page knows', () => states.at(-1)?.invite === now.link);
    assert.equal(new Set(states.map(r => r.id)).size, 1); // the page tells rooms apart by this, so it keeps drafts and the open file
    shut();
    await until('the page knows it closed', () => A.state().room!.reachable === false);
    assert.ok(A.state().feed.some((e: any) => /Tailscale stopped/.test(e.text)));
    ws.close(); await A.close();
    A = await host({ home, publicHost: undefined, addresses: () => ['192.168.1.5'], parts });
    await A.api.rejoin({});
    await until('open again without asking', () => A.state().room!.reachable); // friends may be waiting
    await A.api.leave({});
    assert.equal(closes, 1);
  } finally { ws.close(); await A.close(); }
});

test('a new invite link puts everyone out but the host, and the old one never works again', async () => {
  const home = tmp(), fa = tmp(), fb = tmp(); let A = await host({ home });
  const B = await host(), C = await host();
  try {
    await A.api.create({ name: 'Ana', room: 'r', folder: fa });
    const old = A.state().room!.invite;
    await B.api.join({ name: 'sam', link: old, folder: fb });
    await until('sam is in', () => B.state().room?.connected && A.state().peers.length === 2);
    const { link } = await A.api.newLink({}) as any;
    assert.notEqual(link, old);
    assert.equal(link.split('#')[0], old.split('#')[0]); // same room
    await until('sam is out', () => B.state().room!.denied);
    await until('the host is back', () => A.state().room!.connected && A.state().peers.length === 1);
    writeFileSync(join(fa, 'after.txt'), 'x');
    // Two people in one process, which the app never has: macOS can drop a change when a second folder is watched right after it.
    await until('the host has the file', () => A.state().files.includes('after.txt'));
    await assert.rejects(async () => B.api.newLink({}), /only the person who hosts/);
    await B.api.join({ name: 'sam', link, folder: fb });
    await until('sam is in again', () => existsSync(join(fb, 'after.txt')));
    await A.close();
    A = await host({ home });
    await A.api.rejoin({});
    await until('the host is in after a restart', () => A.state().room!.connected);
    await C.api.join({ name: 'eve', link: old.replace(/:\d+/, /:\d+/.exec(A.state().room!.invite)![0]), folder: tmp() });
    await until('the old link is refused', () => C.state().room!.denied);
  } finally { for (const p of [A, B, C]) await p.close(); }
});

test('joining a room on Tailscale sets it up on the friend\'s computer too', async () => {
  const ran: string[] = [], A = await host({ addresses: () => ['192.168.1.5'], parts: { clis: async () => ({ fixPath: async () => {} }), needs: async () => ({ needs: async () => MISSING, runNeed: (id: string) => { ran.push(id); return { done: new Promise(() => {}), stop() {} }; } }) } });
  try {
    await A.api.join({ name: 'sam', link: 'http://192.168.1.9:7341/r/abc#key=k', folder: tmp() });
    await A.api.leave({});
    assert.deepEqual(A.state().setup, []);
    await A.api.join({ name: 'sam', link: 'http://100.64.1.2:7341/r/abc#key=k', folder: tmp() });
    await until('Tailscale starts', () => ran.length);
    assert.deepEqual([ran, A.state().room!.reachable, A.state().setup[0].state], [['tailscale'], false, 'busy']);
    await assert.rejects(async () => A.api.join({ name: 'sam', link: 'http://100.64.1.2:7341/r/abc?key=k', folder: tmp() }), /not an invite link/);
  } finally { await A.close(); }
});

test('local server: /mcp needs a local host and a live token; pages carry a content policy; only plain names are served', async () => {
  const web = tmp();
  writeFileSync(join(web, 'index.html'), '<p>hi'); writeFileSync(join(web, 'font-2.woff2'), 'f'); writeFileSync(join(web, 'notes.txt'), 'x'); mkdirSync(join(web, 'sub'));
  const A = await host({ assets: { web, hl: join(web, 'index.html') } });
  try {
    const raw = (path: string, headers: Record<string, string>) => new Promise<number>(r => get(`${A.url}${path}`, { headers }, s => { s.resume(); r(s.statusCode!); }));
    assert.equal(await raw('/mcp', { host: 'evil.example:80' }), 403);
    assert.equal((await fetch(`${A.url}/mcp`, { method: 'POST', headers: { 'x-overprint': '1', authorization: 'Bearer made-up' }, body: '{}' })).status, 401);
    const page = await fetch(A.url);
    assert.match(page.headers.get('content-security-policy')!, /^default-src 'none'; script-src 'self';.*frame-ancestors 'none'$/);
    const font = await fetch(`${A.url}/font-2.woff2`);
    assert.deepEqual([font.status, font.headers.get('content-type')], [200, 'font/woff2']);
    for (const p of ['/notes.txt', '/fx.js', '/%2e%2e/room.json', '/sub/x.js']) assert.equal((await fetch(A.url + p)).status, 404, p);
  } finally { await A.close(); }
});

// The whole path a real Claude agent takes: launch flags, config file, token in the environment, MCP over HTTP, the board.
test('a claude agent gets the team tools over MCP and works a job alone', { skip: process.platform === 'win32' }, async () => {
  const bin = tmp(), old = process.env.PATH, folder = tmp();
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}
const fs = require('node:fs'), args = process.argv.slice(2), out = o => console.log(JSON.stringify({ session_id: 's-1', ...o }));
const cfg = JSON.parse(fs.readFileSync(args.find(a => a.startsWith('--mcp-config=')).slice(13), 'utf8')).mcpServers.overprint;
const auth = cfg.headers.Authorization.replace(/\\$\\{(\\w+)\\}/, (_, v) => process.env[v]), prompt = fs.readFileSync(0, 'utf8');
const call = async (name, a) => { const r = await fetch(cfg.url, { method: 'POST', headers: { authorization: auth, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: a } }) }); return (await r.json()).result; };
(async () => {
  out({ type: 'system', subtype: 'init' });
  let text = 'nothing to do';
  if (prompt.includes('YOU LEAD')) text = (await call('add_tasks', { tasks: [{ title: 'one', paths: ['a.txt'] }] })).isError ? 'refused' : 'split';
  else if (prompt.includes('YOUR TASK')) { fs.writeFileSync('a.txt', 'made'); text = (await call('finish_task', { task: 1, note: 'made it' })).isError ? 'refused' : 'built'; }
  else if (prompt.includes('THE JOB IS DONE')) text = 'all done' + (args.includes('--resume') ? ', same session' : '');
  out({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  out({ type: 'result', subtype: 'success', is_error: false, result: text });
})();
`, { mode: 0o755 });
  process.env.PATH = `${bin}:${old}`;
  const A = await host();
  try {
    await A.api.create({ name: 'gio', room: 'x', folder });
    await until('connected', () => A.state().room?.connected);
    await A.api.addAgent({ name: 'Ann', cli: 'claude' });
    await until('agent here', () => A.state().agents.length === 1);
    await A.api.job({ text: 'make a file' });
    await until('summed up', () => A.state().feed.some(e => e.text.startsWith('all done')));
    assert.deepEqual(A.state().feed.filter(e => e.kind === 'agent' || e.kind === 'error').map(e => e.text), ['split', 'built', 'all done, same session']);
    assert.equal(A.state().board.tasks[0].status, 'done');
    assert.equal(readFileSync(join(folder, 'a.txt'), 'utf8'), 'made');
  } finally { process.env.PATH = old; await A.close(); }
});

// Same for a model behind an API key: real key store, real client, real file tools; only the model server is fake.
test('an API agent splits, builds and sums up a job with a saved key', async () => {
  const auth = new Set<unknown>(), folder = tmp(), home = tmp();
  const model = createServer(async (req, res) => {
    auth.add(req.headers.authorization);
    if (req.url === '/v1/models') { res.writeHead(200, { 'content-type': 'application/json' }); return void res.end('{"data":[{"id":"fake-coder"}]}'); }
    let raw = ''; for await (const c of req) raw += c;
    const { messages } = JSON.parse(raw), ask = messages.findLast((m: any) => m.role === 'user').content as string;
    const step = messages.length - 1 - messages.findLastIndex((m: any) => m.role === 'user'); // messages since the prompt
    const tool = (name: string, args: object) => ({ tool_calls: [{ index: 0, id: `c${step}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
    const delta = ask.includes('YOU LEAD') ? step ? { content: 'split' } : tool('add_tasks', { tasks: [{ title: 'one', paths: ['a.txt'] }] })
      : ask.includes('YOUR TASK') ? step === 0 ? tool('write_file', { path: 'a.txt', content: 'made' }) : step === 2 ? tool('finish_task', { task: 1, note: 'made it' }) : { content: 'built' }
      : { content: 'all done' };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end([{ choices: [{ index: 0, delta }] }, { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' in delta ? 'tool_calls' : 'stop' }] }].map(x => `data: ${JSON.stringify(x)}\n\n`).join('') + 'data: [DONE]\n\n');
  });
  await new Promise<void>(r => model.listen(0, '127.0.0.1', () => r()));
  const A = await host({ home });
  try {
    const { provider } = await post(A, 'saveProvider', { name: 'Fake', style: 'openai', baseUrl: `http://127.0.0.1:${(model.address() as any).port}/v1`, key: KEY });
    assert.deepEqual((await post(A, 'providerModels', { id: provider.id })).models, ['fake-coder']);
    await A.api.create({ name: 'gio', room: 'x', folder });
    await until('connected', () => A.state().room?.connected);
    await A.api.addAgent({ name: 'Mo', cli: 'api', providerId: provider.id, model: 'fake-coder' });
    await until('agent here', () => A.state().agents.length === 1);
    assert.equal(A.state().mine[0].providerId, provider.id);
    await A.api.job({ text: 'make a file' });
    await until('summed up', () => A.state().feed.some(e => e.text === 'all done'));
    assert.deepEqual(A.state().feed.filter(e => ['agent', 'error', 'tool'].includes(e.kind)).map(e => e.text), ['add_tasks', 'split', 'Write a.txt', 'finish_task #1', 'built', 'all done']);
    assert.equal(readFileSync(join(folder, 'a.txt'), 'utf8'), 'made');
    assert.deepEqual([...auth], [`Bearer ${KEY}`]);
    for (const f of readdirSync(home, { recursive: true, withFileTypes: true })) if (f.isFile()) assert.ok(!readFileSync(join(f.parentPath, f.name)).includes(KEY), `${f.name} has the key in plain text`);
  } finally { await A.close(); model.closeAllConnections(); model.close(); }
});

// Known files belong to a room. A new room that starts empty must not look like "everybody deleted everything".
test('a folder used for a second room keeps its files; what a room deletes or replaces goes to the trash', async () => {
  const A = await host({}), B = await host({}), fa = tmp(), fb = tmp();
  const rd = (dir: string, f: string) => { try { return readFileSync(join(dir, f), 'utf8'); } catch { return null; } };
  writeFileSync(join(fa, 'app.js'), 'mine');
  writeFileSync(join(fb, 'app.js'), 'theirs, never shared');
  try {
    await A.api.create({ name: 'gio', room: 'one', folder: fa });
    await until('shared', () => A.state().files.includes('app.js'));
    await A.api.leave({});
    assert.ok(rd(fa, '.overprint/known.json')?.includes('app.js'));
    await A.api.create({ name: 'gio', room: 'two', folder: fa });
    await until('connected', () => A.state().room?.connected);
    await until('shared again', () => A.state().files.includes('app.js'));
    assert.equal(rd(fa, 'app.js'), 'mine');
    // A friend joins with a folder that already has a different app.js: the room's copy wins, theirs is kept aside.
    await B.api.join({ name: 'mina', link: A.state().room!.invite, folder: fb });
    await until('friend has it', () => rd(fb, 'app.js') === 'mine');
    assert.equal(rd(fb, '.overprint/trash/app.js'), 'theirs, never shared');
    // A deletes it: it disappears at B too, and stays in B's trash.
    rmSync(join(fa, 'app.js'));
    await until('deleted at the friend', () => rd(fb, 'app.js') === null);
    assert.equal(rd(fb, '.overprint/trash/app.js'), 'mine');
  } finally { await B.close(); await A.close(); }
});

test('starter agents take the next free name, and "connected" means the room\'s agents are known', async () => {
  const A = await host(), B = await createPeer({ home: tmp(), port: 0 });
  try {
    await A.api.create({ name: 'gio', room: 'demo', folder: tmp() }); await until('A connected', () => A.state().room?.connected);
    const p = (await A.api.saveProvider({ name: 'On this computer', style: 'openai', baseUrl: 'http://127.0.0.1:1/v1' }) as any).provider, q = (await B.api.saveProvider({ name: 'On this computer', style: 'openai', baseUrl: 'http://127.0.0.1:1/v1' }) as any).provider;
    const starters = (id: string) => [{ name: 'Claude', cli: 'claude' }, { name: 'Codex', cli: 'codex' }, { name: 'Local', cli: 'api', providerId: id, model: 'm' }];
    for (const s of starters(p.id)) await A.api.addAgent({ ...s, numbered: true });
    await until('three agents', () => A.state().agents.length === 3);
    const seen: any[] = [], page = new WebSocket(`${B.url.replace('http', 'ws')}/ws`, { origin: B.url }); page.on('message', m => seen.push(JSON.parse(String(m)))); await once(page, 'message');
    await B.api.join({ name: 'sam', link: A.state().room!.invite, folder: tmp() });
    await until('B connected', () => seen.some(m => m.room?.connected));
    assert.equal(seen.find(m => m.room?.connected).agents.length, 3); // the first moment the page adds its agents
    for (const s of starters(q.id)) await B.api.addAgent({ ...s, numbered: true });
    await until('six agents', () => A.state().agents.length === 6);
    assert.deepEqual(A.state().agents.map(a => a.name).sort(), ['Claude', 'Claude2', 'Codex', 'Codex2', 'Local', 'Local2']);
    assert.throws(() => B.api.addAgent({ name: 'Claude', cli: 'claude' }), /already an agent called Claude/); // a name someone typed is not changed
  } finally { await B.close(); await A.close(); }
});

test('a file still being checked when its room is left does not reach the next room', { skip: process.platform === 'win32' }, async () => {
  const bin = tmp(), mark = join(bin, 'asked'), was = process.env.PATH, real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim(), one = tmp();
  execFileSync('git', ['init', '-q'], { cwd: one });
  const A = await host();
  try {
    await A.api.create({ name: 'gio', room: 'one', folder: one }); await until('room one', () => A.state().room?.connected);
    writeFileSync(join(bin, 'git'), `#!/bin/sh\ntouch '${mark}'\nsleep 1\nexec '${real}' "$@"\n`, { mode: 0o755 });
    process.env.PATH = `${bin}:${was}`;
    await new Promise(r => setTimeout(r, 300)); // the watcher starts a moment after the room
    writeFileSync(join(one, 'private-to-one.txt'), 'x');
    await until('git to be asked', () => existsSync(mark));
    process.env.PATH = was;
    await A.api.create({ name: 'gio', room: 'two', folder: tmp() }); await until('room two', () => A.state().room?.connected && A.state().room?.name === 'two');
    await new Promise(r => setTimeout(r, 1200));
    const B = await createPeer({ home: tmp(), port: 0 });
    try { await B.api.join({ name: 'sam', link: A.state().room!.invite, folder: tmp() }); await until('B in two', () => B.state().room?.connected); assert.deepEqual(B.state().files, []); } finally { await B.close(); }
  } finally { process.env.PATH = was; await A.close(); }
});
