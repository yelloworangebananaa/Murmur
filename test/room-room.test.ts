// Room domain (no sockets) plus the hub's per-IP lockout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { WebSocket } from 'ws';
import { Room, MAX_HOPS, type Member, type Out } from '../src/room/room.ts';
import { createRoomHub } from '../src/room/hub.ts';
import { connect } from '../src/room/wire.ts';
import { sha256 } from '../src/shared.ts';

function setup() {
  const room = new Room({ id: 'r', name: 'demo', key: 'k' });
  const join = (id: string, agent: string) => {
    const [p] = room.join({ peerId: id, name: id, folder: '', os: '' });
    room.receive(p, { t: 'agents', list: [{ id: `${id}-ag`, name: agent, cli: 'claude', status: 'idle' }] });
    return p;
  };
  return { room, A: join('a', 'Ann'), B: join('b', 'Bob'), C: join('c', 'Cy') };
}
const wakes = (out: Out[]) => out.filter(o => o.m.t === 'wake').map(o => [o.to!.id, (o.m as any).hops]);
const notes = (out: Out[]) => out.flatMap(o => o.m.t === 'feed' && o.m.ev.kind === 'note' ? [o.m.ev.text] : []);
const file = (path: string, s: string, base?: string) => ({ t: 'file' as const, path, b64: Buffer.from(s).toString('base64'), base });

test('room: joining sends welcome, snapshot, board, synced, history to the joiner; presence and a note to all', () => {
  const room = new Room({ id: 'r', name: 'demo', key: 'k', files: { 'a.txt': { b64: 'eA==', hash: 'h', by: 'x', at: 0 } } });
  const [p, out] = room.join({ peerId: 'p', name: 'sam', folder: '/f', os: 'linux' });
  assert.deepEqual(out.filter(o => o.to === p).map(o => o.m.t), ['welcome', 'file', 'board', 'synced', 'history']);
  assert.deepEqual(out.filter(o => !o.to).map(o => o.m.t), ['presence', 'feed']);
  assert.deepEqual(notes(out), ['sam joined']);
  // A stale member (replaced by a reconnect of the same computer) leaving changes nothing.
  room.join({ peerId: 'p', name: 'sam', folder: '/f', os: 'linux' });
  assert.deepEqual(room.leave(p), []);
});

test('room: @all wakes every agent except the sender; @Name wakes one', () => {
  const { room, A, B, C } = setup();
  assert.deepEqual(wakes(room.receive(A, { t: 'feed', agentId: 'a-ag', text: '@all go', hops: 0 })), [['b', 1], ['c', 1]]);
  assert.deepEqual(wakes(room.receive(B, { t: 'say', text: '@all go' })), [['a', 0], ['b', 0], ['c', 0]]); // a human wakes their own agent too
  assert.deepEqual(wakes(room.receive(C, { t: 'say', text: 'hi @bob' })), [['b', 0]]);
  const now = (out: Out[]) => out.flatMap(o => o.m.t === 'wake' ? [o.m.now] : []);
  assert.deepEqual([now(room.receive(C, { t: 'say', text: 'hi @bob' })), now(room.receive(A, { t: 'feed', agentId: 'a-ag', text: '@Bob hi', hops: 0 }))], [[true], [undefined]]); // only people interrupt
  assert.deepEqual(wakes(room.receive(C, { t: 'feed', agentId: 'not-mine', text: '@all' })), []); // agent ids are per owner
});

test(`room: the ${MAX_HOPS + 1}th agent-to-agent hop pauses with a note`, () => {
  const { room, A } = setup();
  assert.deepEqual(wakes(room.receive(A, { t: 'feed', agentId: 'a-ag', text: '@Bob more', hops: MAX_HOPS - 1 })), [['b', MAX_HOPS]]);
  const out = room.receive(A, { t: 'feed', agentId: 'a-ag', text: '@Bob more', hops: MAX_HOPS });
  assert.deepEqual(wakes(out), []);
  assert.match(notes(out)[0], /Paused the agent back-and-forth/);
  assert.deepEqual(room.feed.at(-2)!.to, ['Bob']); // the message itself is still shown
});

test('room: a stale-base edit is merged and sent back to the sender too', () => {
  const { room, A, B } = setup();
  const v1 = 'a\nb\nc\n';
  let out = room.receive(A, file('x.txt', v1));
  assert.ok(out.every(o => o.except === A)); // the author already has it
  room.receive(B, file('x.txt', 'B\nb\nc\n', sha256(v1)));
  out = room.receive(A, file('x.txt', 'a\nb\nA\n', sha256(v1))); // A had not seen B's edit
  assert.deepEqual(notes(out), ['Merged simultaneous edits to x.txt (b + a).']);
  const f = out.find(o => o.m.t === 'file')!;
  assert.equal(f.except, undefined);
  assert.equal(Buffer.from((f.m as any).b64, 'base64').toString(), 'B\nb\nA\n');
  // Blocked or unsafe paths never enter the room.
  for (const path of ['.git/config', '../x', '.env']) assert.deepEqual(room.receive(A, file(path, 'x')), []);
});

test('room: chat is capped per 10 s; file sync is not', () => {
  const { room, A } = setup(); // setup already spent 1 post (agents)
  let fed = 0;
  for (let i = 0; i < 130; i++) fed += room.receive(A, { t: 'say', text: `m${i}` }).length ? 1 : 0;
  assert.equal(fed, 119);
  assert.equal(room.receive(A, file('late.txt', 'x')).length, 1);
});

test('hub: an address with too many wrong links is locked out', async () => {
  const hub = await createRoomHub({ dataDir: mkdtempSync(join(tmpdir(), 'overprint-room-')), port: 0, host: '127.0.0.1' });
  const { id } = hub.createRoom('r');
  const tryKey = () => connect(new WebSocket(`ws://127.0.0.1:${hub.port}/ws`), id, 'wrong', { peerId: 'p', name: 'x', folder: '' });
  try {
    for (let i = 0; i < 10; i++) assert.deepEqual(await tryKey(), { denied: 'room not found or wrong link' });
    assert.deepEqual(await tryKey(), { denied: 'too many wrong links from your address; try again later' });
  } finally { await hub.close(); }
});

test('room: host sets the agent reply limit; null means unlimited; it persists and is announced', () => {
  const { room, A } = setup();
  const out = room.setMaxHops(2);
  assert.deepEqual(notes(out), ['Agent reply limit set to 2 by the host.']);
  assert.equal((out.find(o => o.m.t === 'presence')!.m as any).maxHops, 2);
  assert.deepEqual(wakes(room.receive(A, { t: 'feed', agentId: 'a-ag', text: '@Bob more', hops: 1 })), [['b', 2]]);
  assert.deepEqual(wakes(room.receive(A, { t: 'feed', agentId: 'a-ag', text: '@Bob more', hops: 2 })), []);
  assert.deepEqual(notes(room.setMaxHops(null)), ['Agent reply limit set to unlimited by the host.']);
  assert.deepEqual(wakes(room.receive(A, { t: 'feed', agentId: 'a-ag', text: '@Bob more', hops: 500 })), [['b', 501]]);
  assert.equal(new Room(JSON.parse(JSON.stringify(room))).maxHops, null);
  assert.equal(new Room({ id: 'r', name: 'old', key: 'k' }).maxHops, MAX_HOPS); // rooms saved before the setting
});

test('okHops: whole numbers 0-1000 or null (unlimited); anything else is invalid', async () => {
  const { okHops } = await import('../src/room/wire.ts');
  assert.equal(okHops(0), 0); assert.equal(okHops(1000), 1000); assert.equal(okHops(null), null);
  for (const bad of [-1, 1001, 2.5, '4', undefined, NaN, Infinity]) assert.equal(okHops(bad), undefined, String(bad));
});

// ---------------- the board in the room ----------------
const op = (op: any, agentId?: string) => ({ t: 'board' as const, rid: 'r1', agentId, op });
const status = (room: Room, p: Member, status: string, seen?: number) => room.receive(p, { t: 'agents', list: p.agents.map(a => ({ ...a, status, seen })) });
const reply = (out: Out[]) => out.map(o => o.m).find(m => m.t === 'reply') as any;
const woken = (out: Out[]) => out.flatMap(o => o.m.t === 'wake' ? [{ to: o.to!.id, seq: o.m.seq!, as: o.m.as, text: o.m.text }] : []);

test('room: a peer acts on the board only for its own agents, and cannot claim someone else\'s agent id', () => {
  const { room, A, B } = setup();
  status(room, A, 'working'); status(room, B, 'working');
  room.receive(A, op({ op: 'add', tasks: [{ title: 'one' }] }));
  assert.deepEqual(reply(room.receive(B, op({ op: 'take', task: 1 }, 'a-ag'))), { t: 'reply', rid: 'r1', ok: false, error: 'that is not one of your agents' });
  const fake = room.receive(B, { t: 'agents', list: [...B.agents, { id: 'a-ag', name: 'Ann', cli: 'claude', status: 'working' }, { id: 'a', name: 'boss', cli: 'claude', status: 'idle' }] });
  assert.equal((fake.find(o => o.m.t === 'presence')!.m as any).agents.length, 3);
  assert.equal(reply(room.receive(B, op({ op: 'take', task: 1 }, 'a-ag'))).ok, false);
  assert.throws(() => room.board.setLead('a', []), /agent/);
});

test('room: two agents take one task at the same moment; exactly one gets it', () => {
  const { room, A, B, C } = setup();
  for (const p of [A, B, C]) status(room, p, 'working');
  room.receive(C, op({ op: 'add', tasks: [{ title: 'one' }] }));
  const got = [room.receive(B, op({ op: 'take', task: 1 }, 'b-ag')), room.receive(A, op({ op: 'take', task: 1 }, 'a-ag'))].map(reply);
  assert.deepEqual(got.map(r => r.ok), [true, false]);
  assert.match(got[1].error, /belongs to Bob/);
  assert.equal(got[0].tasks[0].owner.name, 'Bob');
});

test('room: an "idle" sent before the wake arrived does not count as a finished turn', () => {
  const { room, A } = setup();
  const [w] = woken(room.receive(A, op({ op: 'add', tasks: [{ title: 'one', to: 'Ann' }] })));
  assert.equal(w.to, 'a');
  assert.deepEqual(woken(status(room, A, 'idle')), []); // crossed on the wire: has not seen the wake
  assert.deepEqual(woken(status(room, A, 'working', w.seq)), []);
  const [nudge] = woken(status(room, A, 'idle', w.seq)); // now the turn really ended
  assert.match(nudge.text, /turn ended/);
  status(room, A, 'idle', w.seq);
  assert.equal(room.board.tasks[0].status, 'doing');
  status(room, A, 'idle', nudge.seq);
  assert.ok(room.board.tasks[0].needsPerson);
});

test('room: a peer leaving mid-task frees it for the others', () => {
  const { room, A, B } = setup();
  status(room, B, 'working');
  room.receive(A, op({ op: 'add', tasks: [{ title: 'one', to: 'Ann' }] }));
  status(room, B, 'idle');
  const out = room.leave(A);
  assert.deepEqual([room.board.tasks[0].owner?.name, woken(out).map(w => w.to)], ['Bob', ['b']]);
  const at = (t: string) => out.findIndex(o => o.m.t === t);
  assert.ok(at('board') < at('wake')); // the agent finds its task on the board
});

test('room: after a dropped connection an agent still at work takes its task back, unless someone else has it', () => {
  for (const taken of [false, true]) {
    const { room, A, B, C } = setup();
    for (const p of [B, C]) status(room, p, 'working');
    const [w] = woken(room.receive(A, op({ op: 'add', tasks: [{ title: 'one', to: 'Ann' }] })));
    room.leave(A);
    if (taken) status(room, B, 'idle');
    const [again] = room.join({ peerId: 'a', name: 'a', folder: '', os: '' });
    assert.deepEqual(woken(room.receive(again, { t: 'agents', list: [{ id: 'a-ag', name: 'Ann', cli: 'claude', status: 'working', seen: w.seq }] })), []);
    assert.equal(reply(room.receive(again, op({ op: 'take', task: 1 }, 'a-ag'))).ok, !taken);
    assert.equal(room.board.tasks[0].owner!.name, taken ? 'Bob' : 'Ann');
  }
});

test('room: a job is posted as chat and wakes only the lead', () => {
  const { room, A, B } = setup();
  let out = room.receive(B, { t: 'job', text: 'build a game, @all' });
  assert.deepEqual(woken(out).map(w => [w.to, w.as, w.text]), [['a', 'job', 'build a game, @all']]);
  assert.equal(room.feed.at(-1)!.kind, 'chat');
  room.receive(A, { t: 'lead', agentId: 'c-ag' });
  out = room.receive(B, { t: 'job', text: 'again' });
  assert.deepEqual(woken(out).map(w => w.to), ['c']);
  room.receive(A, { t: 'lead', agentId: 'gone' });
  assert.equal(room.board.lead, 'c-ag');
  const empty = new Room({ id: 'r', name: 'x', key: 'k' }), [p] = empty.join({ peerId: 'p', name: 'sam', folder: '', os: '' });
  assert.match(notes(empty.receive(p, { t: 'job', text: 'go' }))[0], /No agent/);
});

test('room: board wakes do not use up the agent reply limit; the spam cap never loses a status', () => {
  const { room, A, B } = setup();
  room.setMaxHops(0);
  const [w] = woken(room.receive(A, op({ op: 'add', tasks: [{ title: 'x', to: 'Bob' }] }, 'a-ag')));
  assert.equal(w.to, 'b');
  for (let i = 0; i < 130; i++) room.receive(B, { t: 'say', text: 'x' });
  assert.match(reply(room.receive(B, op({ op: 'clear' }))).error, /too many/);
  status(room, B, 'working', w.seq);
  assert.equal(B.agents[0].status, 'working');
});

test('room: board and lead are saved with the room', () => {
  const { room, A } = setup();
  room.receive(A, { t: 'lead', agentId: 'b-ag' });
  room.receive(A, op({ op: 'add', tasks: [{ title: 'one' }, { title: 'two', after: [-1] }] }));
  const again = new Room(JSON.parse(JSON.stringify(room))), [p, out] = again.join({ peerId: 'a', name: 'a', folder: '', os: '' });
  assert.deepEqual(again.board.tasks.map(t => [t.title, t.status, t.after]), [['one', 'todo', []], ['two', 'todo', [1]]]);
  assert.equal((out.find(o => o.to === p && o.m.t === 'board')!.m as any).board.lead, 'b-ag');
});

// Behind the web address everyone comes from this computer, and the header says who it is.
async function atHub(f: (h: { hub: Awaited<ReturnType<typeof createRoomHub>>; open(from: string): WebSocket; join(id: string, key: string, from?: string, n?: number): Promise<string> }) => Promise<void>) {
  const hub = await createRoomHub({ dataDir: mkdtempSync(join(tmpdir(), 'overprint-room-')), port: 0, host: '127.0.0.1' }), socks: WebSocket[] = [];
  const open = (from: string) => { const ws = new WebSocket(`ws://127.0.0.1:${hub.port}/ws`, { headers: { 'x-forwarded-for': from } }); ws.on('error', () => {}); socks.push(ws); return ws; };
  const join1 = async (id: string, key: string, from = '203.0.113.7', n = 0) => { const c = await connect(open(from), id, key, { peerId: `peer-${n}`, name: 'x', folder: '' }); return !c ? 'closed' : 'denied' in c ? c.denied : 'in'; };
  try { await f({ hub, open, join: join1 }); } finally { for (const s of socks) s.terminate(); await hub.close(); }
}
const LOCKED = 'too many wrong links from your address; try again later', WRONG = 'room not found or wrong link', REPLACED = 'this invite link was replaced; ask for the new one';

test('hub: behind the web address people are told apart, and a visitor cannot choose who they are', () => atHub(async ({ hub, join }) => {
  const { id, key } = hub.createRoom('r');
  for (let i = 0; i < 10; i++) assert.equal(await join(id, 'wrong'), WRONG);
  assert.equal(await join(id, key), LOCKED);
  assert.equal(await join(id, key, '8.8.8.8, 203.0.113.7'), LOCKED); // what the visitor wrote in the header does not help
  assert.equal(await join(id, key, '203.0.113.8'), 'in');
}));

test('hub: a class behind one address gets in at the same moment, and a replaced link locks nobody out', () => atHub(async ({ hub, join }) => {
  const { id, key } = hub.createRoom('class');
  assert.deepEqual(new Set(await Promise.all(Array.from({ length: 30 }, (_, i) => join(id, key, undefined, i)))), new Set(['in']));
  const fresh = hub.newKey(id);
  for (let i = 0; i < 12; i++) assert.equal(await join(id, key, undefined, i), REPLACED); // their apps come back by themselves
  assert.equal(await join(id, fresh), 'in');
}));

test('hub: strangers get few connections and little memory before they show the link', () => atHub(async ({ hub, open, join }) => {
  const { id, key } = hub.createRoom('r'), first = (ws: WebSocket) => new Promise<string>(ok => { ws.once('message', () => ok('challenge')); ws.once('close', () => ok('closed')); });
  const big = open('203.0.113.9'); await first(big);
  big.send(Buffer.alloc(1 << 20)); // far more than a hello
  await new Promise(r => big.once('close', r));
  assert.deepEqual(new Set(await Promise.all(Array.from({ length: 50 }, () => first(open('203.0.113.7'))))), new Set(['challenge']));
  assert.equal(await join(id, key), 'closed'); // not refused for good: the app tries again
  assert.equal(await join(id, key, '203.0.113.8'), 'in');
}));

test('hub: only the open room lets people in; the link of a closed one works again when it is opened', () => atHub(async ({ hub, open, join }) => {
  const a = hub.createRoom('a'), ws = open('203.0.113.7');
  assert.ok(await connect(ws, a.id, a.key, { peerId: 'peer-a', name: 'x', folder: '' }));
  const out = new Promise(r => ws.once('close', r)), b = hub.createRoom('b');
  hub.openRoom(null); hub.openRoom(b.id); await out;
  assert.equal(await join(a.id, a.key), 'closed');
  assert.equal(await join(b.id, b.key), 'in');
  hub.openRoom(a.id);
  assert.equal(await join(a.id, a.key), 'in');
}));

test('hub: the invite page explains itself and hands the link to the app without sending the key anywhere', async () => {
  const hub = await createRoomHub({ dataDir: mkdtempSync(join(tmpdir(), 'overprint-room-')), port: 0, host: '127.0.0.1' });
  try {
    const res = await fetch(`http://127.0.0.1:${hub.port}/r/abc`), html = await res.text();
    assert.match(html, /Open in Overprint/);
    assert.match(html, /'overprint:\/\/join#' \+ encodeURIComponent\(location\.href\)/);
    assert.match(html, /https:\/\/github\.com\/yelloworangebananaa\/Overprint\/releases\/latest/);
    assert.doesNotMatch(html, /npm|terminal/i);
    assert.match(res.headers.get('content-security-policy')!, /default-src 'none'/);
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  } finally { await hub.close(); }
});
