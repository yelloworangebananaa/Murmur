// This computer's agents with a fake turn runner: queueing, batching, PLAN/CLAIM tracking, stop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sep } from 'node:path';
import { createCrew, type Turn } from '../src/room/crew.ts';

function setup(view: Partial<ReturnType<Parameters<typeof createCrew>[0]['room']>> = {}) {
  const turns: { prompt: string; out: (k: 'agent' | 'tool' | 'error', t: string, path?: string) => void; end: () => void; stopped: boolean; extra?: string[] }[] = [];
  const sent: any[] = [];
  const turn: Turn = o => {
    let end!: () => void;
    const t = { prompt: o.prompt, out: o.onOut, end: () => end(), stopped: false, extra: o.extra };
    turns.push(t);
    return { done: new Promise<void>(r => { end = r; }), stop: () => { t.stopped = true; } };
  };
  const crew = createCrew({ turn, send: m => sent.push(m), room: () => ({ name: 'demo', me: 'gio', peers: [{ name: 'gio' }], agents: [], feed: [], cwd: `${sep}x`, ...view }) });
  crew.load([{ id: 'a1', name: 'Ann', cli: 'claude', cmd: 'claude -p', model: 'opus' }]);
  return { crew, turns, sent };
}
const tick = () => new Promise(r => setImmediate(r));

test('crew: messages queued during a turn run together as the next turn, at the batch\'s highest hop', async () => {
  const { crew, turns, sent } = setup();
  crew.wake('a1', { from: 'gio', text: 'first', hops: 0 });
  assert.equal(turns.length, 1);
  assert.deepEqual(turns[0].extra, ['--model', 'opus', '--permission-mode', 'acceptEdits', '--disallowedTools=Bash,PowerShell,Monitor,SendMessage,RemoteTrigger,SavePlugin', '--setting-sources=', '--strict-mcp-config']);
  assert.equal(crew.busy(), 'Ann');
  crew.wake('a1', { from: 'Bob', text: 'second', hops: 3 });
  crew.wake('a1', { from: 'Cy', text: 'third', hops: 1 });
  assert.equal(turns.length, 1);
  turns[0].end(); await tick();
  assert.equal(turns.length, 2);
  assert.match(turns[1].prompt, /\[Bob\] second\n\[Cy\] third$/);
  turns[1].out('agent', 'done');
  assert.deepEqual(sent.at(-1), { t: 'feed', agentId: 'a1', kind: 'agent', text: 'done', hops: 3 });
  const at = (f: string) => ['', 'x', f].join(sep);
  turns[1].out('tool', `Edit ${at('a.ts')}`, at('a.ts'));
  assert.deepEqual([sent.at(-1).text, sent.at(-1).path], ['Edit a.ts', 'a.ts']); // not where the folder is on this computer
  turns[1].out('tool', 'Read /etc/hosts', '/etc/hosts');
  assert.equal(sent.at(-1).path, undefined);
  turns[1].end(); await tick();
  assert.equal(turns.length, 2);
  assert.equal(crew.busy(), undefined);
  crew.wake('nobody', { from: 'x', text: 'y', hops: 0 });
});

test('crew: a person who mentions a working agent interrupts it; it answers first, then goes on with what it was doing', async () => {
  const s = boardSetup();
  s.crew.wake('a1', { from: 'gio', text: 'build the shop', hops: 0, as: 'job' });
  s.crew.wake('a1', { from: 'Bob', text: '@Ann which port?', hops: 1 });
  assert.equal(s.turns[0].stopped, false); // another agent waits its turn
  s.crew.wake('a1', { from: 'sam', text: '@Ann what are you doing?', hops: 0, now: true });
  s.crew.wake('a1', { from: 'sam', text: '@Ann hello?', hops: 0, now: true });
  assert.equal(s.turns[0].stopped, true);
  assert.deepEqual(s.sent.filter(m => m.t === 'feed').map(m => [m.kind, m.text]), [['tool', 'Paused to answer sam']]); // once
  await tick();
  assert.equal(s.turns.length, 2);
  const p: string = s.turns[1].prompt;
  assert.match(p, /You were in the middle of this[^\n]*\n\[gio\] build the shop\n/);
  assert.match(p, /YOU LEAD THIS JOB/); // what it was doing is not lost
  assert.match(p, /sam wrote to you while you were working\. Answer that first/);
  assert.match(p, /\[Bob\] @Ann which port\?\n\[sam\] @Ann what are you doing\?\n\[sam\] @Ann hello\?$/);
  assert.ok(!s.status().some(([x]) => x === 'idle')); // the board must not think the work is over
  await s.turns[1].end();
  assert.equal(s.turns.length, 2);
  // Stop wins over an answer that is still on its way.
  s.crew.wake('a1', { from: 'gio', text: 'go', hops: 0, now: true });
  s.crew.wake('a1', { from: 'gio', text: 'and?', hops: 0, now: true });
  s.crew.stop('a1'); await tick();
  assert.deepEqual([s.turns.length, s.crew.list()[0].status], [3, 'stopped']);
});

test('crew: a new job stops a busy lead; it splits the job in a turn of its own, then goes back to its work', async () => {
  const s = boardSetup();
  s.board.tasks = [T(1, { status: 'doing', owner: ann })];
  s.crew.wake('a1', { from: 'overprint', text: 'work on #1', hops: 0 });
  s.crew.wake('a1', { from: 'gio', text: 'build a shop', hops: 0, as: 'job', now: true });
  assert.equal(s.turns[0].stopped, true);
  await tick();
  assert.match(s.turns[1].prompt, /YOU LEAD THIS JOB[^]*\[gio\] build a shop$/);
  assert.doesNotMatch(s.turns[1].prompt, /YOUR TASK|work on #1/);
  await s.turns[1].end();
  assert.match(s.turns[2].prompt, /YOUR TASK[^]*in the middle of this[^\n]*\n\[overprint\] work on #1$/);
  assert.doesNotMatch(s.turns[2].prompt, /YOU LEAD/);
  await s.turns[2].end();
  assert.deepEqual([s.turns.length, s.status().at(-1)![0]], [3, 'idle']);
});

test('crew: a new job is still split when the task it interrupted is taken away meanwhile', async () => {
  const s = boardSetup();
  s.board.tasks = [T(1, { status: 'doing', owner: ann })];
  s.crew.wake('a1', { from: 'overprint', text: 'work on #1', hops: 0 });
  s.crew.wake('a1', { from: 'gio', text: 'forget that, build a shop', hops: 0, as: 'job', now: true });
  await tick();
  s.board.tasks = [];
  s.crew.board({ lead: null, tasks: [] });
  assert.equal(s.turns[1].stopped, false);
});

test('crew: a mention while a finished turn waits for the board does not run that turn again', async () => {
  const s = boardSetup('gemini'); let land!: (r: any) => void;
  s.wait(new Promise(r => { land = r; }));
  s.crew.wake('a1', { from: 'gio', text: 'build the shop', hops: 0, as: 'job' });
  s.turns[0].onOut('agent', 'TASK: one');
  await s.turns[0].end();
  s.crew.wake('a1', { from: 'gio', text: '@Ann hi', hops: 0, now: true });
  land({ ok: true }); await tick(); await tick();
  assert.equal(s.turns.length, 2);
  assert.doesNotMatch(s.turns[1].prompt, /YOU LEAD|in the middle of this/);
});

test('crew: PLAN/CLAIM lines become status, cleared after the turn', async () => {
  const { crew, turns, sent } = setup();
  crew.wake('a1', { from: 'gio', text: 'go', hops: 0 });
  turns[0].out('agent', 'ok\nPLAN: fix login\nCLAIM: src/a.ts, src/b.ts');
  assert.deepEqual(crew.list()[0], { id: 'a1', name: 'Ann', cli: 'claude', model: 'opus', effort: undefined, status: 'working', doing: 'fix login', claims: ['src/a.ts', 'src/b.ts'] });
  assert.equal(sent.filter(m => m.t === 'agents').at(-1).list[0].doing, 'fix login');
  turns[0].end(); await tick();
  assert.deepEqual([crew.list()[0].status, crew.list()[0].doing, crew.list()[0].claims], ['idle', undefined, []]);
});

test('crew: the prompt names the room, other agents and their claims, and recent chat', () => {
  const { crew, turns } = setup({
    agents: [{ id: 'a1', name: 'Ann', cli: 'claude', status: 'idle', claims: ['mine.ts'] }, { id: 'b1', name: 'Bob', cli: 'codex', status: 'working', doing: 'tests', owner: 'sam', claims: ['test/x.ts'] }],
    feed: [{ id: '1', at: 0, kind: 'chat', from: 'sam', fromKind: 'human', text: 'hello all' }, { id: '2', at: 0, kind: 'tool', from: 'Bob', fromKind: 'agent', text: 'Edit x' }],
  });
  crew.wake('a1', { from: 'sam', text: '@Ann help', hops: 0 });
  const p = turns[0].prompt;
  assert.match(p, /going in circles.*stop @mentioning other agents.*write to the people/s);
  assert.match(p, /do not try to finish the whole thing yourself/);
  assert.match(p, /Never @mention an agent just to say you are done/);
  assert.doesNotMatch(p, /When you finish.*@mention/);
  assert.match(p, /You are "Ann", an AI coding agent in the Overprint room "demo"/);
  assert.match(p, /- @Bob \(codex, run by sam\): working - tests/);
  assert.match(p, /claimed \(ask before editing them\): test\/x\.ts \(Bob\)$/m);
  assert.doesNotMatch(p, /mine\.ts/);
  assert.match(p, /\[sam\] hello all/);
  assert.doesNotMatch(p, /Edit x/);
});

test('crew: stop empties the queue and stops the turn; at most 20 messages wait', async () => {
  const { crew, turns } = setup();
  crew.wake('a1', { from: 'gio', text: 'go', hops: 0 });
  for (let i = 0; i < 25; i++) crew.wake('a1', { from: 'gio', text: `m${i}`, hops: 0 });
  crew.stop('a1');
  assert.ok(turns[0].stopped);
  turns[0].end(); await tick();
  assert.equal(turns.length, 1);

  const b = setup();
  b.crew.wake('a1', { from: 'gio', text: 'go', hops: 0 });
  for (let i = 0; i < 25; i++) b.crew.wake('a1', { from: 'gio', text: `m${i}`, hops: 0 });
  b.turns[0].end(); await tick();
  assert.equal(b.turns[1].prompt.split('\n').filter(l => /^\[gio\] m\d+$/.test(l)).length, 20);
  assert.match(b.turns[1].prompt, /\[gio\] m5\n/);
});

// ---------------- the board ----------------
const T = (n: number, x: object = {}) => ({ id: `t${n}`, n, title: `task ${n}`, detail: `detail ${n}`, paths: [`src/${n}`], after: [], status: 'todo' as const, by: 'gio', rounds: 0, at: 0, ...x });
const ann = { id: 'a1', name: 'Ann' }, bob = { id: 'b1', name: 'Bob' };
function boardSetup(cli = 'claude') {
  const turns: any[] = [], sent: any[] = [], ops: any[] = [], open = new Set<string>();
  const board = { lead: null as string | null, tasks: [] as any[] };
  let result: any = { ok: true };
  const crew = createCrew({ send: m => sent.push(m), op: async (id, op) => { ops.push([id, op]); return result; },
    team: (a, hops) => { open.add(a.id); return { mcp: { url: 'u', tokenEnv: 'E', token: `tok${hops}` }, call: async () => ({ ok: true, text: '' }), close: () => { open.delete(a.id); } }; },
    room: () => ({ name: 'demo', me: 'gio', peers: [{ name: 'gio' }], agents: [{ ...ann, cli, status: 'idle' }, { ...bob, cli: 'codex', status: 'idle', owner: 'sam' }], feed: [], cwd: '/x', board }),
    turn: o => { let end!: () => void; const t = { ...o, stopped: false, end: () => { end(); return tick(); } }; turns.push(t); return { done: new Promise<void>(r => { end = r; }), stop: () => { t.stopped = true; end(); } }; } });
  crew.load([{ ...ann, cli, cmd: 'x', providerId: 'p' }]);
  const status = () => sent.filter(m => m.t === 'agents').map(m => [m.list[0].status, m.list[0].seen]);
  return { crew, turns, sent, ops, open, board, status, fail: (error: string) => { result = { ok: false, error }; }, wait: (p: Promise<any>) => { result = p; } };
}

test('crew: lead, owner, reviewer, summary and chat turns get different instructions', async () => {
  const s = boardSetup(), wake = (as?: any) => { s.crew.wake('a1', { from: 'gio', text: 'go', hops: 0, as }); return s.turns.at(-1).prompt as string; };
  const heads = (p: string) => ['YOU LEAD THIS JOB', 'YOUR TASK', 'REVIEW THIS TASK', 'THE JOB IS DONE', 'Answer the new messages'].filter(h => p.includes(h));
  let p = wake('job');
  assert.deepEqual(heads(p), ['YOU LEAD THIS JOB']);
  assert.match(p, /There are 2 agents.*add_tasks|add_tasks.*There are 2 agents/s);
  await s.turns.at(-1).end();
  s.board.tasks = [T(1, { status: 'doing', owner: ann }), T(2, { status: 'doing', owner: bob })];
  p = wake();
  assert.deepEqual(heads(p), ['YOUR TASK']);
  assert.match(p, /YOUR TASK[^\n]*\n#1 task 1\ndetail 1\nPaths: src\/1\n/);
  assert.match(p, /call finish_task/);
  assert.match(p, /never work on a task someone else owns.*#2 \[doing\] task 2 - Bob/s);
  assert.equal(s.crew.list()[0].doing, 'task 1');
  await s.turns.at(-1).end();
  s.board.tasks = [T(1, { status: 'review', owner: bob, reviewer: ann, note: 'done it' })];
  p = wake();
  assert.deepEqual(heads(p), ['REVIEW THIS TASK']);
  assert.match(p, /by Bob:\n#1 task 1.*Their note: done it.*Call review_task/s);
  await s.turns.at(-1).end();
  s.board.tasks = [T(1, { status: 'done', owner: bob, note: 'built it' })];
  p = wake('summary');
  assert.deepEqual(heads(p), ['THE JOB IS DONE']);
  assert.match(p, /built it/);
  await s.turns.at(-1).end();
  assert.deepEqual(heads(wake()), ['Answer the new messages']);
});

test('crew: tool access lives exactly as long as the turn; the turn knows its agent', async () => {
  const s = boardSetup('api');
  s.crew.wake('a1', { from: 'gio', text: 'go', hops: 2 });
  const [t] = s.turns;
  assert.deepEqual([...s.open], ['a1']);
  assert.deepEqual([t.agent.cli, t.agent.providerId, t.team.mcp.token], ['api', 'p', 'tok2']);
  t.history.push('kept');
  await t.end();
  assert.equal(s.open.size, 0);
  s.crew.wake('a1', { from: 'gio', text: 'more', hops: 0 });
  assert.deepEqual(s.turns[1].history, ['kept']);
});

test('crew: idle is only reported when nothing is queued, with the last wake it saw', async () => {
  const s = boardSetup();
  s.crew.wake('a1', { from: 'overprint', text: 'one', hops: 0, seq: 5 });
  s.crew.wake('a1', { from: 'overprint', text: 'two', hops: 0, seq: 6 });
  await s.turns[0].end();
  assert.ok(!s.status().some(([x]) => x === 'idle'));
  await s.turns[1].end();
  assert.deepEqual(s.status().at(-1), ['idle', 6]);
  s.crew.wake('a1', { from: 'overprint', text: 'three', hops: 0, seq: 7 });
  s.crew.stop('a1'); await tick();
  assert.deepEqual(s.status().at(-1), ['stopped', 7]);
  s.crew.wake('a1', { from: 'gio', text: '@Ann back to work', hops: 0, seq: 8 });
  await s.turns.at(-1).end();
  assert.deepEqual(s.status().at(-1), ['idle', 8]);
});

test('crew: an agent whose task went to someone else stops; one that finished or handed it over keeps going', async () => {
  const s = boardSetup(), start = () => { s.board.tasks = [T(1, { status: 'doing', owner: ann })]; s.crew.wake('a1', { from: 'overprint', text: 'x', hops: 0 }); return s.turns.at(-1); };
  let t = start();
  s.crew.board({ lead: null, tasks: [T(1, { status: 'review', owner: ann })] });
  s.crew.board({ lead: null, tasks: [T(1, { status: 'todo', owner: undefined })] });
  assert.equal(t.stopped, false);
  await t.end();
  t = start();
  const handed = s.crew.act('a1', { op: 'assign', task: 1, to: 'Bob' });
  s.crew.board({ lead: null, tasks: [T(1, { status: 'doing', owner: ann })] }); // an older broadcast still on its way
  s.crew.board({ lead: null, tasks: [T(1, { status: 'doing', owner: bob })] });
  await handed;
  assert.equal(t.stopped, false);
  await t.end();
  t = start();
  s.crew.board({ lead: null, tasks: [T(1, { status: 'doing', owner: bob })] });
  assert.equal(t.stopped, true);
  await tick();
  assert.equal(s.crew.list()[0].status, 'idle');
  // Back online: take a freed task back, unless someone else has it by now.
  t = start();
  s.crew.board({ lead: null, tasks: [T(1)] }, true);
  assert.deepEqual([t.stopped, s.ops.at(-1)], [false, ['a1', { op: 'take', task: 1 }]]);
  s.crew.board({ lead: null, tasks: [T(1, { status: 'doing', owner: bob })] });
  assert.equal(t.stopped, true);
});

test('crew: CLIs without MCP use reply lines; a refusal shows in the room; tool agents\' prose is not parsed', async () => {
  const s = boardSetup('custom');
  s.crew.wake('a1', { from: 'gio', text: 'go', hops: 0, as: 'job' });
  assert.equal(s.open.size, 0);
  const p = s.turns[0].prompt;
  assert.match(p, /"TASK: <what to do/);
  assert.doesNotMatch(p, /add_tasks|finish_task|review_task/);
  s.turns[0].onOut('agent', p); // a CLI that echoes its prompt does not trigger anything
  assert.deepEqual(s.ops, []);
  s.fail('#1 belongs to Bob');
  s.turns[0].onOut('agent', 'TAKE: #1'); await tick();
  assert.deepEqual(s.ops, [['a1', { op: 'take', task: 1 }]]);
  assert.ok(s.sent.some(m => m.kind === 'error' && m.text === 'Board: #1 belongs to Bob'));
  // The turn is over only when the hub has answered, or the next prompt would still show the old board.
  let answer!: (r: any) => void;
  s.wait(new Promise(r => { answer = r; }));
  s.turns[0].onOut('agent', 'FINISH: #1 ok');
  s.crew.wake('a1', { from: 'gio', text: 'next', hops: 0 });
  await s.turns[0].end();
  assert.equal(s.turns.length, 1);
  answer({ ok: true }); await tick();
  assert.equal(s.turns.length, 2);
  const c = boardSetup('claude');
  c.crew.wake('a1', { from: 'gio', text: 'go', hops: 0 });
  c.turns[0].onOut('agent', 'TAKE: #1');
  assert.deepEqual(c.ops, []);
});
