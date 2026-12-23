import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codexStep, runTurn } from '../src/room/agent.ts';

const tmp = () => mkdtempSync(join(tmpdir(), 'overprint-claude-'));

test('room turn: stop() kills a child that ignores SIGTERM', async () => {
  const dir = tmp(), script = join(dir, 'stubborn.mjs');
  writeFileSync(script, `process.on('SIGTERM', () => {}); console.log('up'); setInterval(() => {}, 1000);`);
  const out: string[] = [];
  const t = runTurn({ template: `'${process.execPath}' '${script}'`, prompt: 'hi', cwd: dir, onOut: (_k, s) => out.push(s) });
  for (let i = 0; i < 100 && !out.length; i++) await new Promise(r => setTimeout(r, 50));
  const t0 = Date.now();
  t.stop();
  const done = await Promise.race([t.done.then(() => true), new Promise(r => setTimeout(r, 6000, false))]);
  assert.equal(done, true, 'turn never ended');
  assert.ok(Date.now() - t0 < 5000);
});

// Runs `script` as the CLI; returns what the feed got, the sessions, and each start's arguments (the script logs them).
const LOG = `import { appendFileSync, readFileSync } from 'node:fs'; const argv = process.argv.slice(2); appendFileSync('argv.log', JSON.stringify(argv) + '\\n');`;
async function play(args: string, script: string, o: Partial<Parameters<typeof runTurn>[0]> = {}) {
  const dir = tmp(), file = join(dir, 'cli.mjs'), feed: string[][] = [], sids: string[] = [];
  writeFileSync(file, LOG + script);
  await runTurn({ template: `'${process.execPath}' '${file}' ${args}`, prompt: 'hi', cwd: dir, onOut: (k, t) => feed.push([k, t]), onSession: s => sids.push(s), ...o }).done;
  return { feed, sids, argv: readFileSync(join(dir, 'argv.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l) as string[]) };
}
const FIXTURE = join(import.meta.dirname, 'fixtures', 'codex-0.177.4.jsonl'); // real `codex exec --json` output, ids and paths replaced
const SID = '00000000-0000-4000-8000-000000000001';

test('codex --json: text, tool steps once each, and the session id', async () => {
  const r = await play('exec --json -', `process.stdout.write(readFileSync(${JSON.stringify(FIXTURE)}));`);
  assert.deepEqual(r.sids, [SID]);
  assert.deepEqual(r.feed, [
    ['agent', 'I’ll check the room status, save the number, and verify the file.'],
    ['tool', 'mcp__overprint__room_status'],
    ['tool', 'Bash printf 4271 > num.txt'],
    ['tool', 'Bash cat num.txt'],
    ['tool', 'Edit /work/a.txt'],
    ['agent', '4271'],
  ]);
});

test('codex --json: a failed turn is one error; retry notices stay out of the feed', async () => {
  const lines = [{ type: 'thread.started', thread_id: 't1' }, { type: 'error', message: 'Reconnecting... 1/5' }, { type: 'turn.failed', error: { message: 'usage limit reached' } }];
  const r = await play('exec --json -', `for (const l of ${JSON.stringify(lines)}) console.log(JSON.stringify(l)); process.exitCode = 1;`);
  assert.deepEqual(r.feed, [['error', 'usage limit reached']]);
  assert.deepEqual(codexStep({ type: 'item.completed', item: { id: 'i', type: 'web_search', query: 'node 24' } }, new Set()).out, [['tool', 'WebSearch node 24']]);
  assert.deepEqual(codexStep({ type: 'item.started', item: null }, new Set()).out, []);
});

test('resume: codex gets its sandbox flags before `resume`; a session that is gone starts a new one quietly', async () => {
  const script = `if (argv.includes('resume')) { console.error('Error: no rollout found for thread id'); process.exit(1); }
    console.log(JSON.stringify({ type: 'thread.started', thread_id: 'new' })); console.log(JSON.stringify({ type: 'item.completed', item: { id: '1', type: 'agent_message', text: readFileSync(0, 'utf8') } }));`;
  const r = await play('exec --json -', script, { resume: 'old', extra: ['--sandbox', 'workspace-write'] });
  assert.deepEqual(r.argv, [['exec', '--json', '--sandbox', 'workspace-write', 'resume', 'old', '-'], ['exec', '--json', '--sandbox', 'workspace-write', '-']]);
  assert.deepEqual([r.feed, r.sids], [[['agent', 'hi']], ['new']]);

  // Claude also prints an error result before it quits.
  const c = await play('--output-format stream-json', `if (argv.includes('--resume')) { console.log(JSON.stringify({ type: 'result', is_error: true, result: 'No conversation found' })); process.exit(1); }
    console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'c2' }));`, { resume: 'old' });
  assert.deepEqual([c.feed, c.sids, c.argv.length], [[], ['c2'], 2]);
});

test('resume: an opened session that fails is reported, not run twice; a bad id is never passed on', async () => {
  const fail = `console.log(JSON.stringify({ type: 'thread.started', thread_id: 'old' })); console.log(JSON.stringify({ type: 'turn.failed', error: { message: 'boom' } })); process.exitCode = 1;`;
  const r = await play('exec --json -', fail, { resume: 'old' });
  assert.deepEqual([r.argv.length, r.feed], [1, [['error', 'boom']]]);
  assert.deepEqual((await play('exec --json -', fail, { resume: '--yolo' })).argv, [['exec', '--json', '-']]);
});

test('mcp config reaches claude as a private file that is gone after the turn', async () => {
  const r = await play('--output-format stream-json', `const f = argv.at(-1).split('=')[1]; console.log(JSON.stringify({ type: 'result', is_error: true, result: f + '|' + readFileSync(f, 'utf8') }));`,
    { mcpConfig: '{"x":1}', extra: ['--mcp-config={mcpfile}'] });
  const [file, body] = r.feed[0][1].split('|');
  assert.equal(body, '{"x":1}');
  assert.equal(existsSync(file), false);
});

test('a logged-out CLI says where to log in inside the app, once', async () => {
  const claude = await play('--output-format stream-json', `
    console.log(JSON.stringify({ type: 'assistant', session_id: '${SID}', message: { model: '<synthetic>', content: [{ type: 'text', text: 'Not logged in · Please run /login' }] } }));
    console.log(JSON.stringify({ type: 'result', is_error: true, session_id: '${SID}', result: 'Not logged in · Please run /login' })); process.exitCode = 1;`);
  const codex = await play('exec --json -', "console.error('Error: Not logged in. Run `codex login` or set CODEX_API_KEY.'); process.exitCode = 1;");
  for (const { feed } of [claude, codex]) { assert.equal(feed.length, 1); assert.equal(feed[0][0], 'error'); assert.match(feed[0][1], /open Agents and models and log in/); }
});
