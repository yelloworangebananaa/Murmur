// Live typing: what a half-written reply shows, what stays private, and that drafts never reach the stored feed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeLive, draftOf, liveSender, LIVE_MAX, type LiveMsg, type Read } from '../src/room/live.ts';
import { Room } from '../src/room/room.ts';
import { hubMsg, peerMsg } from '../src/room/wire.ts';

test('draftOf: every prefix of a tool call reads as a prefix of the file, whatever it is cut inside', () => {
  const content = 'const a = "x\\\\";\n\t// \u00e9 \ud83d\ude00 "content": "no"\n', json = JSON.stringify({ file_path: '/x/a.ts', content }).replace('\u00e9', '\\u00e9');
  let last = '';
  for (let i = 0; i <= json.length; i++) {
    const d = draftOf('Write', json.slice(0, i));
    if (!d) { assert.equal(last, ''); continue; }
    assert.equal(d.path, '/x/a.ts');
    assert.ok(content.startsWith(d.text), `cut at ${i}: ${JSON.stringify(d.text)}`);
    last = d.text;
  }
  assert.equal(last, content);
  assert.deepEqual(draftOf('Edit', '{"file_path":"a.ts","old_string":"one","new_string":"tw'), { path: 'a.ts', old: 'one', text: 'tw' });
  assert.deepEqual(draftOf('mcp__overprint__send_message', '{"to":["Codex"],"text":"hi th'), { text: 'hi th' });
  for (const [tool, args] of [['Write', '{"content":"secret'], ['Write', '{"file_path":"a.t'], ['Bash', '{"command":"export KEY=1'], ['Edit', '{"file_path":"a","old_string":"x']]) assert.equal(draftOf(tool, args), null, tool + args);
});

test('claudeLive: one reader per block; subagents and thinking stay out', () => {
  const got: Read[] = [], on = claudeLive(r => got.push(r)), ev = (event: any, x = {}) => on({ type: 'stream_event', event, ...x });
  ev({ type: 'content_block_start', content_block: { type: 'thinking' } }); ev({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hm' } });
  ev({ type: 'content_block_start', content_block: { type: 'text' } });
  ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'one' } });
  ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'other' } }, { parent_tool_use_id: 't' });
  ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: ' two' } });
  ev({ type: 'content_block_start', content_block: { type: 'text' } }); ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'next' } });
  assert.deepEqual([...new Set(got)].map(r => r()), [{ text: 'one two' }, { text: 'next' }]);
});

test('liveSender: sends only what is new, in parts, and never a file the room does not share', () => {
  const sent: LiveMsg[] = [], live = liveSender(m => sent.push(m), 'a1', '/x/', 0);
  const type = (d: ReturnType<Read>) => { live.on(() => d); live.end(); };
  const d = { text: 'ab' }, read = () => d;
  live.on(read); live.on(read); d.text = 'abc'; live.end();
  assert.deepEqual(sent.splice(0), [{ t: 'live', agentId: 'a1', at: 0, text: 'abc' }]);
  type({ path: '/x/src/a.ts', text: 'z'.repeat(LIVE_MAX + 5), old: 'y' });
  assert.deepEqual(sent.map(m => [m.at, m.text.length, m.path, m.old]), [[0, LIVE_MAX, 'src/a.ts', 'y'], [LIVE_MAX, 5, undefined, undefined]]);
  sent.length = 0;
  for (const path of ['/x/.env', '/x/.git/config', '/x/.claude/settings.json', '/x2/a.ts', '../a.ts', '/etc/passwd']) type({ path, text: 'secret' });
  assert.deepEqual(sent, []);
});

test('liveSender: a file .gitignore hides is never shown, and a new file waits for the answer', async () => {
  const sent: LiveMsg[] = [], live = liveSender(m => sent.push(m), 'a1', '/x/', 0, async p => p !== 'secrets.json'), nap = () => new Promise(r => setTimeout(r, 5));
  const type = async (d: { path: string; text: string }) => { live.on(() => d); await nap(); live.end(); await nap(); };
  await type({ path: '/x/secrets.json', text: 'password' });
  assert.deepEqual(sent, []);
  await type({ path: '/x/a.ts', text: 'code' });
  assert.deepEqual(sent, [{ t: 'live', agentId: 'a1', at: 0, text: 'code', path: 'a.ts' }]);
});

test('room: drafts go to everyone, are not stored, do not use up messages, and only come from your own agents', () => {
  const room = new Room({ id: 'r', name: 'demo', key: 'k' }), [p] = room.join({ peerId: 'a', name: 'a', folder: '', os: '' });
  room.receive(p, { t: 'agents', list: [{ id: 'ag', name: 'Ann', cli: 'claude', status: 'working' }] });
  const before = JSON.stringify(room), live = (x = {}): any => peerMsg({ t: 'live', agentId: 'ag', at: 0, text: 'hi', ...x });
  assert.deepEqual(room.receive(p, live()), [{ m: { t: 'live', agentId: 'ag', at: 0, text: 'hi' }, except: undefined }]);
  for (const bad of [{ agentId: 'other' }, { path: '.env' }, { path: '../x' }, { path: '.claude/settings.json' }]) assert.deepEqual(room.receive(p, live(bad)), [], JSON.stringify(bad));
  for (let i = 0; i < 1000; i++) room.receive(p, live());
  assert.deepEqual(room.receive(p, live()), []); // over its allowance
  assert.equal(JSON.stringify(room), before);
  assert.ok(room.receive(p, { t: 'say', text: 'still here' }).some(o => o.m.t === 'feed'));
  for (const bad of [{ at: -1 }, { at: 1.5 }, { text: 5 }, { agentId: '' }]) assert.equal(peerMsg({ t: 'live', agentId: 'ag', at: 0, text: '', ...bad }), null);
  assert.equal((hubMsg({ t: 'live', agentId: 'ag', at: 0, text: 'x'.repeat(9999) }) as LiveMsg).text.length, LIVE_MAX);
});
