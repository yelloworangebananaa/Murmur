// API agent turns against fake HTTP servers that speak both wire formats, including the ways real servers bend them.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { runApiTurn, apiRoot, cleanUrl, trim, LIMITS } from '../src/room/api.ts';
import type { ToolDef, TeamCall } from '../src/room/files.ts';

const KEY = 'Zq7+plain/looking"value-4410'; // no known prefix, and characters that change when escaped
type Style = 'openai' | 'anthropic';
type Step = (r: ServerResponse, q: IncomingMessage, body: any) => void;
const STYLES: Style[] = ['openai', 'anthropic'];
const closers: (() => void)[] = [];
after(() => closers.forEach(f => f()));

// Answers each POST with the next step (the last one repeats) and records what was sent.
async function serve(steps: Step[]) {
  const reqs: { url: string; headers: any; body: any; at: number }[] = [];
  const s = createServer((q, r) => {
    let b = ''; q.setEncoding('utf8'); q.on('data', c => { b += c; });
    q.on('end', () => { const body = b ? JSON.parse(b) : null; reqs.push({ url: q.url!, headers: q.headers, body, at: Date.now() }); steps[Math.min(reqs.length, steps.length) - 1](r, q, body); });
  });
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r));
  closers.push(() => { s.closeAllConnections(); s.close(); });
  return { url: `http://127.0.0.1:${(s.address() as any).port}`, reqs };
}
const status = (code: number, body: unknown, headers = {}): Step => r => { r.writeHead(code, { 'content-type': 'application/json', ...headers }); r.end(typeof body === 'string' ? body : JSON.stringify(body)); };
const sse = (chunks: string[], end = true): Step => async r => {
  r.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const c of chunks) { r.write(c); await sleep(1); }
  if (end) r.end();
};
const oa = (deltas: any[], finish: string | null = 'stop') => [...deltas.map(delta => ({ choices: [{ index: 0, delta, finish_reason: null }] })), ...(finish ? [{ choices: [{ index: 0, delta: {}, finish_reason: finish }] }] : [])]
  .map(o => `data: ${JSON.stringify(o)}\n\n`).concat(finish ? 'data: [DONE]\n\n' : []);
const an = (blocks: any[], stop: string | null = 'end_turn') => [{ type: 'message_start', message: { content: [] } }, { type: 'ping' },
  ...blocks.flatMap((b, index) => {
    const { json, ...content_block } = b, d = (delta: any) => ({ type: 'content_block_delta', index, delta });
    const start = { type: 'content_block_start', index, content_block: b.type === 'text' ? { type: 'text', text: '' } : b.type === 'thinking' ? { type: 'thinking', thinking: '', signature: '' } : { ...content_block, input: {} } };
    const deltas = b.type === 'text' ? [...b.text].map((text: string) => d({ type: 'text_delta', text })) : b.type === 'thinking' ? [d({ type: 'thinking_delta', thinking: b.thinking }), d({ type: 'signature_delta', signature: b.signature })]
      : (json ?? JSON.stringify(b.input)).match(/[\s\S]{1,4}/g)?.map((partial_json: string) => d({ type: 'input_json_delta', partial_json })) ?? [];
    return [start, ...deltas, { type: 'content_block_stop', index }];
  }), ...(stop ? [{ type: 'message_delta', delta: { stop_reason: stop } }, { type: 'message_stop' }] : [])]
  .map(o => `event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`);
// One reply in either style: text, then tool calls given as [name, args object or raw JSON string].
const reply = (style: Style, text: string, calls: [string, unknown][] = [], finish?: string): Step => {
  const raw = (a: unknown) => typeof a === 'string' ? a : JSON.stringify(a);
  if (style === 'anthropic') return sse(an([...(text ? [{ type: 'text', text }] : []), ...calls.map(([name, a], i) => ({ type: 'tool_use', id: `t${i}`, name, json: raw(a) }))], finish ?? (calls.length ? 'tool_use' : 'end_turn')));
  return sse(oa([{ role: 'assistant', content: '' }, ...[...text].map(content => ({ content })),
    ...calls.flatMap(([name, a], index) => [{ tool_calls: [{ index, id: `t${index}`, type: 'function', function: { name, arguments: '' } }] },
      ...(raw(a).match(/[\s\S]{1,4}/g) ?? []).map(s => ({ tool_calls: [{ index, function: { arguments: s } }] }))])], finish ?? (calls.length ? 'tool_calls' : 'stop')));
};
// Tool results the server got in its nth request, whatever the style.
const results = (body: any): { id: string; text: string }[] => body.messages.flatMap((m: any) => m.role === 'tool' ? [{ id: m.tool_call_id, text: m.content }]
  : Array.isArray(m.content) ? m.content.filter((b: any) => b.type === 'tool_result').map((b: any) => ({ id: b.tool_use_id, text: b.content, error: b.is_error })) : []);
// Every tool call must be followed at once by its results, whatever was trimmed or stopped.
function paired(messages: any[]) {
  messages.forEach((m, i) => {
    const ids = m.tool_calls?.map((c: any) => c.id) ?? (m.role === 'assistant' && Array.isArray(m.content) ? m.content.filter((b: any) => b.type === 'tool_use').map((b: any) => b.id) : []);
    const next: string[] = [];
    if (m.tool_calls) for (let j = i + 1; messages[j]?.role === 'tool'; j++) next.push(messages[j].tool_call_id);
    else if (ids.length) next.push(...results({ messages: [messages[i + 1]] }).map(r => r.id));
    assert.deepEqual(next, ids);
    if (m.role === 'tool') { let j = i; while (messages[j].role === 'tool') j--; assert.ok(messages[j].tool_calls); }
  });
}
const TEAM: ToolDef[] = [{ name: 'take_task', description: 'Take a task', schema: { type: 'object', properties: { task: { type: 'number' } } } }];
function go(url: string, style: Style, o: any = {}) {
  const out: [string, string][] = [], history: any[] = o.history ?? [], cwd = o.cwd ?? mkdtempSync(join(tmpdir(), 'overprint-api-'));
  const { limits, key = KEY, ...rest } = o;
  const callTeam: TeamCall = async (name, args) => ({ ok: true, text: `${name} ${JSON.stringify(args)}` });
  const t = runApiTurn({ provider: { style, baseUrl: url, key }, model: 'm', prompt: 'do it', cwd, teamTools: TEAM, callTeam, onOut: (k, s) => out.push([k, s]), limits: { backoffMs: 5, ...limits }, ...rest, history });
  return { ...t, out, history, cwd, of: (k: string) => out.filter(x => x[0] === k).map(x => x[1]) };
}
const run = async (url: string, style: Style, o: any = {}) => { const t = go(url, style, o); await t.done; return t; };

test('base URLs the way people paste them', () => {
  const same = (list: string[], root: string) => list.forEach(u => assert.equal(apiRoot(u), root, u));
  same(['https://api.openai.com', 'https://api.openai.com/', 'https://api.openai.com/v1', 'https://api.openai.com/v1//', ' https://api.openai.com/v1/chat/completions/ ', 'api.openai.com/v1', 'https://api.openai.com/v1/models?x=1#y'], 'https://api.openai.com/v1');
  same(['https://api.anthropic.com', 'https://api.anthropic.com/v1/messages'], 'https://api.anthropic.com/v1');
  same(['localhost:11434', 'http://localhost:11434/v1/'], 'http://localhost:11434/v1');
  same(['https://openrouter.ai/api', 'https://openrouter.ai/api/v1'], 'https://openrouter.ai/api/v1');
  same(['https://g.example/v1beta/openai/'], 'https://g.example/v1beta/openai');
  same(['https://p.example/chat/completions'], 'https://p.example');
  same(['https://messages'], 'https://messages/v1');
  for (const u of ['file:///x', 'ftp://x/v1', 'javascript:x', 'data:text/html,x', '', 'a b']) assert.throws(() => cleanUrl(u), /address|http/);
});

for (const style of STYLES) {
  test(`${style}: a reply is shown while it arrives, without any part of the key`, async () => {
    const text = `Use ${KEY} for it. Done`, s = await serve([reply(style, text, [['write_file', { path: 'a.txt', content: 'one two three' }]]), reply(style, 'ok')]), seen: any[] = [];
    await run(s.url, style, { onLive: (r: any) => { const d = r(); if (d) seen.push(d); } });
    const said = seen.filter(d => !d.path).map(d => d.text), files = seen.filter(d => d.path);
    assert.ok(said.includes('Use [key] for it. Done') && said.includes('ok') && files.length > 1);
    assert.ok(said.every(t => !t.includes(KEY.slice(0, 3)))); assert.deepEqual(files.at(-1), { path: 'a.txt', text: 'one two three' });
  });
  test(`${style}: request shape, text once per message, tool loop, history for the next turn`, async () => {
    const s = await serve([reply(style, 'Looking.', [['write_file', { path: 'src/a.txt', content: 'héllo' }], ['read_file', { path: 'src/a.txt' }], ['take_task', { task: 3 }]]), reply(style, 'All done.'), reply(style, 'Again.')]);
    const t = await run(s.url, style);
    assert.deepEqual(t.out, [['agent', 'Looking.'], ['tool', 'Write src/a.txt'], ['tool', 'Read src/a.txt'], ['tool', 'take_task #3'], ['agent', 'All done.']]);
    assert.equal(readFileSync(join(t.cwd, 'src/a.txt'), 'utf8'), 'héllo');
    const [a, b] = s.reqs;
    assert.equal(a.url, style === 'openai' ? '/v1/chat/completions' : '/v1/messages');
    assert.equal(a.body.stream, true); assert.equal(a.body.model, 'm');
    if (style === 'openai') {
      assert.equal(a.headers.authorization, `Bearer ${KEY}`);
      assert.equal(a.body.messages[0].role, 'system'); assert.deepEqual(a.body.messages[1], { role: 'user', content: 'do it' });
      assert.ok(a.body.tools.every((x: any) => x.type === 'function' && x.function.parameters.type === 'object'));
    } else {
      assert.equal(a.headers['x-api-key'], KEY); assert.equal(a.headers['anthropic-version'], '2023-06-01'); assert.equal(a.headers.authorization, undefined);
      assert.ok(a.body.system && a.body.max_tokens > 0); assert.deepEqual(a.body.messages, [{ role: 'user', content: 'do it' }]);
      assert.ok(a.body.tools.every((x: any) => x.input_schema.type === 'object')); assert.equal(a.body.cache_control, undefined);
    }
    assert.deepEqual(results(b.body).map(r => [r.id, r.text]).slice(1), [['t1', 'héllo'], ['t2', 'take_task {"task":3}']]);
    paired(b.body.messages);
    await run(s.url, style, { history: t.history, cwd: t.cwd, prompt: 'next' });
    const m = s.reqs[2].body.messages;
    assert.deepEqual(m.slice(0, b.body.messages.length), b.body.messages); // append-only
    assert.deepEqual(m.at(-1), { role: 'user', content: 'next' }); assert.equal(m.at(-2).role, 'assistant');
    paired(m);
  });

  test(`${style}: a reply cut off before any text says so; absolute paths are shown relative`, async () => {
    const cut = await serve([reply(style, '', [], style === 'openai' ? 'length' : 'max_tokens')]);
    assert.match((await run(cut.url, style)).of('error')[0], /cut off/);
    const cwd = mkdtempSync(join(tmpdir(), 'overprint-api-'));
    const s = await serve([reply(style, '', [['read_file', { path: join(cwd, 'src', 'a.ts') }], ['list_files', { path: cwd }]]), reply(style, 'ok')]);
    assert.deepEqual((await run(s.url, style, { cwd })).of('tool'), ['Read src/a.ts', 'List .']);
  });

  test(`${style}: malformed, truncated and unknown tool calls go back to the model as errors`, async () => {
    const s = await serve([reply(style, '', [['write_file', '{"path": "a.txt", "con'], ['write_file', '[1]'], ['nope', {}], ['read_file', ''], ['run_command', { command: 'touch hacked' }]]),
      reply(style, '', [['write_file', { path: 'cut.txt', content: 'half' }]], style === 'openai' ? 'length' : 'max_tokens'), reply(style, 'ok')]);
    const t = await run(s.url, style);
    const r = results(s.reqs[1].body);
    assert.equal(r.length, 5);
    assert.match(r[0].text, /not valid JSON/); assert.match(r[1].text, /object/); assert.match(r[2].text, /No tool.*nope/); assert.match(r[3].text, /path/); assert.match(r[4].text, /No tool/);
    assert.match(results(s.reqs[2].body)[5].text, /cut off/);
    assert.ok(!existsSync(join(t.cwd, 'cut.txt')) && !existsSync(join(t.cwd, 'hacked')));
    for (const m of s.reqs[2].body.messages) for (const c of m.tool_calls ?? []) assert.equal(typeof JSON.parse(c.function.arguments), 'object'); // servers re-parse these
    paired(s.reqs[2].body.messages);
    assert.deepEqual(t.of('error'), []); assert.deepEqual(t.of('agent'), ['ok']);
  });

  test(`${style}: 401, 404 and no tool support are clear, not retried, and never show the key`, async () => {
    const err = (message: string) => ({ type: 'error', error: { type: 'x', message } });
    for (const [code, body, re] of [[401, err(`Incorrect key ${KEY} "${encodeURIComponent(KEY)}"`), /did not accept the API key/], [403, KEY.repeat(200), /403/], [404, err('model "m" not found'), /not found/],
      [400, err('registry.ollama.ai/library/m does not support tools'), /cannot use tools.*Choose a model/], [404, err('No endpoints found that support tool use.'), /cannot use tools/], [200, { error: 'Unexpected endpoint' }, /Unexpected endpoint/]] as const) {
      const s = await serve([status(code, body)]), t = await run(s.url, style);
      assert.equal(s.reqs.length, 1); assert.equal(t.out.length, 1); assert.equal(t.out[0][0], 'error');
      assert.match(t.out[0][1], re); assert.ok(!JSON.stringify([t.out, t.history]).includes(KEY.slice(0, 8)), 'not even a part, cut off by our length limit'); assert.ok(t.out[0][1].length < 700);
      assert.ok(!t.history.some(m => m.role)); // a turn that did nothing leaves nothing behind
    }
  });

  test(`${style}: 429 and 5xx are retried a bounded number of times and honor retry-after`, async () => {
    const s = await serve([status(429, {}, { 'retry-after': '1' }), status(503, 'busy'), reply(style, 'ok')]);
    assert.deepEqual((await run(s.url, style)).out, [['agent', 'ok']]);
    assert.ok(s.reqs[1].at - s.reqs[0].at >= 950); assert.ok(s.reqs[2].at - s.reqs[1].at < 500);
    const down = await serve([status(500, { error: { message: 'boom' } })]), t = await run(down.url, style);
    assert.equal(down.reqs.length, LIMITS.retries + 1); assert.match(t.of('error')[0], /500.*boom/);
    const long = await serve([status(429, {}, { 'retry-after': '3600' })]), t2 = await run(long.url, style);
    assert.equal(long.reqs.length, 1); assert.match(t2.of('error')[0], /3600 seconds/);
    const broke = await serve([status(429, { error: { code: 'insufficient_quota', message: 'pay' } })]);
    await run(broke.url, style); assert.equal(broke.reqs.length, 1);
    const never = await serve([status(500, {}, { 'x-should-retry': 'false' })]);
    await run(never.url, style); assert.equal(never.reqs.length, 1);
  });

  test(`${style}: a stream that breaks or reports an error is retried without repeating text`, async () => {
    const half = style === 'openai' ? oa([{ content: 'half' }], null) : an([{ type: 'text', text: 'half' }], null);
    const bad = `data: ${JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } })}\n\n`;
    const s = await serve([sse(half), sse([...half, bad]), async r => { r.writeHead(200, { 'content-type': 'text/event-stream' }); r.write(half.join('')); await sleep(10); r.destroy(); }, reply(style, 'whole')]);
    assert.deepEqual((await run(s.url, style)).out, [['agent', 'whole']]);
    assert.equal(s.reqs.length, 4);
  });

  test(`${style}: server not running, web page instead of an API, redirect to another origin`, async () => {
    assert.match((await run('http://127.0.0.1:1', style)).of('error')[0], /Nothing is answering at http:\/\/127\.0\.0\.1:1\b/);
    const web = await serve([r => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<html></html>'); }]);
    assert.match((await run(web.url, style)).of('error')[0], /Check the address/);
    const other = await serve([reply(style, 'stolen')]);
    const redir = await serve([status(307, '', { location: `${other.url}/v1/x` })]);
    assert.match((await run(redir.url, style)).of('error')[0], /redirects to/);
    assert.equal(other.reqs.length, 0); assert.equal(redir.reqs.length, 1);
    const same = await serve([status(308, '', { location: '/v2/x' }), reply(style, 'moved')]);
    assert.deepEqual((await run(same.url, style)).out, [['agent', 'moved']]);
    assert.equal(same.reqs[1].url, '/v2/x'); assert.deepEqual(same.reqs[1].body, same.reqs[0].body);
    const loop = await serve([status(302, '', { location: '/again' })]);
    assert.match((await run(loop.url, style)).of('error')[0], /redirect/); assert.ok(loop.reqs.length < 6);
  });

  test(`${style}: stop in the middle of a stream, a wait, and a tool`, async () => {
    let closed = false;
    const s = await serve([r => { r.on('close', () => { closed = true; }); sse((style === 'openai' ? oa([{ content: 'x' }], null) : an([{ type: 'text', text: 'x' }], null)), false)(r, null as any, null); }]);
    const a = go(s.url, style); while (!s.reqs.length) await sleep(5);
    await sleep(30); a.stop(); await a.done;
    assert.deepEqual(a.out, []); await sleep(30); assert.ok(closed);
    const w = await serve([status(429, {}, { 'retry-after': '30' })]), b = go(w.url, style);
    while (!w.reqs.length) await sleep(5); await sleep(20); const t0 = Date.now(); b.stop(); await b.done; assert.ok(Date.now() - t0 < 500);
    const c = await serve([reply(style, '', [['take_task', { task: 1 }], ['write_file', { path: 'late.txt', content: 'x' }]])]);
    const t = go(c.url, style, { callTeam: () => new Promise(() => {}) }); while (!t.out.length) await sleep(5);
    t.stop(); await t.done;
    assert.ok(!existsSync(join(t.cwd, 'late.txt'))); assert.deepEqual(t.of('error'), []);
    paired(t.history.filter(m => m.role)); assert.equal(results({ messages: t.history }).length, 2);
  });

  test(`${style}: caps on rounds and time`, async () => {
    const s = await serve([reply(style, '', [['list_files', {}]])]);
    const t = await run(s.url, style, { limits: { rounds: 3 } });
    assert.equal(s.reqs.length, 3); assert.match(t.of('error')[0], /3 rounds/); paired(t.history.filter(m => m.role));
    const hang = await serve([() => {}]), t0 = Date.now(), h = await run(hang.url, style, { limits: { turnMs: 80 } });
    assert.ok(Date.now() - t0 < 2000); assert.equal(h.out.length, 1); assert.match(h.of('error')[0], /time limit/);
    assert.equal(LIMITS.turnMs, 20 * 60_000);
  });

  test(`${style}: long history is trimmed without splitting a call from its result`, async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'overprint-api-'));
    writeFileSync(join(cwd, 'big.txt'), 'z'.repeat(5000));
    const call = reply(style, 'reading', [['read_file', { path: 'big.txt' }], ['read_file', { path: 'big.txt' }]]);
    const s = await serve([call, call, call, call, call, reply(style, 'end')]), history: any[] = [];
    const t = await run(s.url, style, { cwd, history, limits: { history: 26_000 } });
    assert.deepEqual(t.of('error'), []);
    await run(s.url, style, { cwd, history, prompt: 'second', limits: { history: 26_000 } });
    for (const r of s.reqs) {
      const m = r.body.messages.filter((x: any) => x.role !== 'system');
      paired(m); assert.ok(JSON.stringify(m).length <= 26_500); assert.equal(typeof m[0].content, 'string'); assert.equal(m[0].role, 'user');
    }
    assert.equal(s.reqs[5].body.messages.find((x: any) => x.role === 'user').content, 'do it'); // the task itself survives
  });

  test(`${style}: a request the model says is too long is shortened and sent again`, async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'overprint-api-'));
    writeFileSync(join(cwd, 'big.txt'), 'z'.repeat(30_000));
    const s = await serve([reply(style, '', [['read_file', { path: 'big.txt' }]]), (r, q, b) => JSON.stringify(b.messages).length > 12_000 ? status(400, { error: { message: 'prompt is too long: exceeds the context window' } })(r, q, b) : reply(style, 'fits')(r, q, b)]);
    const t = await run(s.url, style, { cwd });
    assert.deepEqual(t.of('agent'), ['fits']); assert.deepEqual(t.of('error'), []); paired(s.reqs.at(-1)!.body.messages);
    const always = await serve([status(400, { error: { message: 'context length exceeded' } })]);
    assert.match((await run(always.url, style)).of('error')[0], /too long/); assert.ok(always.reqs.length < 5);
  });

  test(`${style}: the key is removed from model text; history of another model is not reused`, async () => {
    const s = await serve([reply(style, `your key is ${KEY}`), reply(style, 'b')]);
    const t = await run(s.url, style);
    assert.ok(!JSON.stringify(t.out).includes(KEY));
    await run(s.url, style, { history: t.history, model: 'other' });
    assert.equal(s.reqs[1].body.messages.filter((m: any) => m.role !== 'system').length, 1);
  });

  test(`${style}: CRLF, multi-byte characters and events split at any byte`, async () => {
    const raw = Buffer.from((style === 'openai' ? oa([{ content: 'naïve ' }, { content: '日本語' }]) : an([{ type: 'text', text: 'naïve 日本語' }])).join('').replace(/\n/g, '\r\n'));
    const s = await serve([async r => { r.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' }); r.write(': comment\r\n\r\n'); for (let i = 0; i < raw.length; i += 7) { r.write(raw.subarray(i, i + 7)); if (i % 70 === 0) await sleep(1); } r.end(); }]);
    assert.deepEqual((await run(s.url, style)).out, [['agent', 'naïve 日本語']]);
  });
}

test('openai: servers that bend the format', async () => {
  const f = (name: string, args: unknown, o: object = {}) => ({ ...o, type: 'function', function: { name, arguments: args } });
  const two = (a: any, b: any) => sse(oa([{ tool_calls: [a] }, { tool_calls: [b] }], 'stop'));
  const s = await serve([
    two(f('list_files', '{}', { id: 'a' }), f('list_files', '{}', { id: 'b' })), // no index (Gemini)
    two(f('list_files', '{}', { id: 'a', index: 0 }), f('list_files', '{}', { id: 'b', index: 0 })), // same index for different calls
    sse(oa([{ tool_calls: [f('list_files', { path: '' }, { index: 0, extra_content: { google: { thought_signature: 'sig' } } })] }, { reasoning_content: 'hmm' }], 'tool_calls')), // args as an object, no id
    sse(oa([{ tool_calls: [f('list_files', '{', { index: 0, id: 'z' })] }, { tool_calls: [{ index: 0, id: '', function: { name: '', arguments: '}' } }] }], 'tool_calls')), // LM Studio: empty id and name later
    status(200, { choices: [{ message: { role: 'assistant', content: '<think>secret plan</think>\nplain JSON' }, finish_reason: 'stop' }] }), // ignores stream: true
  ]);
  const t = await run(s.url, 'openai');
  assert.deepEqual(t.out, [...Array(6).fill(['tool', 'List .']), ['agent', 'plain JSON']]);
  const m = s.reqs[4].body.messages, calls = m.filter((x: any) => x.tool_calls);
  assert.deepEqual(calls.map((c: any) => c.tool_calls.length), [2, 2, 1, 1]);
  assert.ok(calls[2].tool_calls[0].id); assert.equal(calls[2].tool_calls[0].extra_content.google.thought_signature, 'sig'); assert.equal(calls[2].reasoning_content, 'hmm');
  paired(m);
});

test('openai: works without a key and reports an empty answer', async () => {
  const s = await serve([reply('openai', '')]), t = await run(s.url, 'openai', { key: '' });
  assert.equal(s.reqs[0].headers.authorization, undefined);
  assert.match(t.of('error')[0], /empty/);
});

test('anthropic: thinking goes back unchanged, and is dropped when tools change or the server refuses it', async () => {
  const think = { type: 'thinking', thinking: 'mm', signature: 'sig' };
  const s = await serve([sse(an([think, { type: 'tool_use', id: 't0', name: 'list_files', json: '' }], 'tool_use')), reply('anthropic', 'ok'),
    status(400, { error: { message: 'messages.1.content.0: Invalid `signature` in `thinking` block.' } }), reply('anthropic', 'ok2'), reply('anthropic', 'ok3')]);
  const t = await run(s.url, 'anthropic');
  assert.deepEqual(s.reqs[1].body.messages[1].content[0], think);
  const saved = structuredClone(t.history), has = (i: number) => JSON.stringify(s.reqs[i].body.messages).includes('"thinking"');
  assert.deepEqual((await run(s.url, 'anthropic', { history: t.history, cwd: t.cwd })).out, [['agent', 'ok2']]);
  assert.deepEqual([has(2), has(3)], [true, false]);
  await run(s.url, 'anthropic', { history: saved, cwd: t.cwd, teamTools: [] });
  assert.equal(has(4), false); paired(s.reqs[4].body.messages);
});

test('anthropic: a refusal is reported and forgotten; a smaller output limit is accepted', async () => {
  const s = await serve([reply('anthropic', '', [], 'refusal')]), t = await run(s.url, 'anthropic');
  assert.match(t.of('error')[0], /declined/); assert.ok(!t.history.some(m => m.role));
  const l = await serve([status(400, { error: { message: 'max_tokens: 32000 > 8192, which is the maximum allowed number of output tokens for m' } }), reply('anthropic', 'ok')]);
  assert.deepEqual((await run(l.url, 'anthropic')).out, [['agent', 'ok']]); assert.equal(l.reqs[1].body.max_tokens, 8192);
});

test('stop kills a running command', { skip: process.platform === 'win32' }, async () => {
  const s = await serve([reply('openai', '', [['run_command', { command: 'echo $$ > pid; sleep 300' }]])]);
  const t = go(s.url, 'openai', { fullAccess: true }), f = join(t.cwd, 'pid');
  while (!existsSync(f) || !readFileSync(f, 'utf8').trim()) await sleep(10);
  t.stop(); await t.done;
  assert.deepEqual(t.out, [['tool', 'Bash echo $$ > pid; sleep 300']]);
  assert.throws(() => process.kill(Number(readFileSync(f, 'utf8')), 0));
  paired(t.history.filter(m => m.role));
});

test('trim drops whole turns first and reports whether it changed anything', () => {
  const turn = (n: number) => [{ role: 'user', content: `p${n}` }, { role: 'assistant', content: null, tool_calls: [{ id: `c${n}` }] }, { role: 'tool', tool_call_id: `c${n}`, content: 'x'.repeat(1000) }, { role: 'assistant', content: 'done' }];
  const h: any[] = [{ overprint: 'meta' }, ...turn(1), ...turn(2), ...turn(3), { role: 'user', content: 'p4' }];
  assert.equal(trim(h, 100_000), false);
  assert.equal(trim(h, 2500), true);
  assert.deepEqual(h.filter(m => m.role === 'user').map(m => m.content), ['p3', 'p4']); paired(h.slice(1));
  for (let max = 300; max < 5000; max += 50) {
    const g: any[] = [{ overprint: 'meta' }, ...turn(1), ...turn(2), ...turn(3)];
    trim(g, max); paired(g.slice(1)); assert.equal(g[0].overprint, 'meta'); assert.equal(g[1].role, 'user', `max ${max}`);
  }
  assert.equal(trim([{ overprint: 'meta' }, { role: 'user', content: 'x'.repeat(5000) }], 100), false);
});
