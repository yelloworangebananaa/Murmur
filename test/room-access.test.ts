// Agent shell access: off by default (no shell, so no running tests or scripts); "full access" is a per-agent opt-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from '../src/room/agent.ts';
import { createRoomHub } from '../src/room/hub.ts';
import { createCrew, type Turn } from '../src/room/crew.ts';

process.env.CODEX_HOME = mkdtempSync(join(tmpdir(), 'overprint-codex-')); // not the developer's own defaults
// Every claude and codex turn leaves the owner's MCP servers, plugins, connectors and hooks out.
const CLAUDE_ONLY = ['--setting-sources=', '--strict-mcp-config'];
const CODEX_ONLY = ['--ignore-user-config', '-c', 'features.apps=false', '-c', 'features.plugins=false', '-c', 'features.hooks=false'];
const NO_SHELL = '--disallowedTools=Bash,PowerShell,Monitor,SendMessage,RemoteTrigger,SavePlugin';
const def = (cli: string, cmd = '', fullAccess?: boolean) => ({ id: 'a', name: 'A', cli, cmd, fullAccess });

test('launch: claude has no shell by default, skips permission checks with full access', () => {
  const off = launch(def('claude', 'claude -p'));
  assert.match(off.template, /^claude -p --output-format stream-json/);
  assert.deepEqual(off.extra, ['--permission-mode', 'acceptEdits', NO_SHELL, ...CLAUDE_ONLY]);
  assert.deepEqual(launch(def('claude', '', true)).extra, ['--permission-mode', 'bypassPermissions', ...CLAUDE_ONLY]);
  assert.deepEqual(launch({ ...def('claude'), model: 'opus' }).extra.slice(0, 2), ['--model', 'opus']);
});

test('launch: other CLIs map to their own switches; presets ignore a stale stored command', () => {
  assert.deepEqual(launch(def('codex')).extra, ['--sandbox', 'workspace-write', '--ignore-rules', '-c', 'shell_environment_policy.ignore_default_excludes=false', ...CODEX_ONLY]);
  assert.deepEqual(launch(def('codex', '', true)).extra, ['--dangerously-bypass-approvals-and-sandbox', ...CODEX_ONLY]);
  const g = launch(def('gemini', 'gemini --yolo')); // saved before access existed
  assert.doesNotMatch(g.template, /--yolo/);
  assert.deepEqual(g.extra, ['--approval-mode', 'auto_edit']);
  assert.deepEqual(launch(def('gemini', '', true)).extra, ['--yolo']);
  assert.equal(JSON.parse(launch(def('opencode')).env!.OPENCODE_PERMISSION).bash, 'deny');
  assert.equal(JSON.parse(launch(def('opencode', '', true)).env!.OPENCODE_PERMISSION).bash, 'allow');
  assert.deepEqual(launch(def('aider')).extra, ['--no-suggest-shell-commands']);
  assert.deepEqual(launch(def('custom', 'mycli --x {promptfile}', true)), { template: 'mycli --x {promptfile}', extra: [], env: undefined });
});

test('crew: turns launch with the agent\'s access', async () => {
  const seen: any[] = [];
  const turn: Turn = o => { seen.push(o); return { done: Promise.resolve(), stop() {} }; };
  const crew = createCrew({ turn, send: () => {}, room: () => ({ name: 'r', peers: [], agents: [], feed: [], cwd: '/x' }) });
  crew.load([def('claude', 'claude -p', true)]);
  crew.wake('a', { from: 'gio', text: 'go', hops: 0 });
  assert.deepEqual(seen[0].extra, ['--permission-mode', 'bypassPermissions', ...CLAUDE_ONLY]);
});

test('launch: codex keeps the default model and effort from the config it no longer loads', () => {
  writeFileSync(join(process.env.CODEX_HOME!, 'config.toml'), 'model = "gpt-a"\nmodel_reasoning_effort = "high"\n[mcp_servers.mine]\nurl = "http://x"\n');
  assert.deepEqual(launch(def('codex')).extra.slice(0, 4), ['-m', 'gpt-a', '-c', 'model_reasoning_effort=high']);
  assert.deepEqual(launch({ ...def('codex'), model: 'gpt-b', effort: 'low' }).extra.slice(0, 4), ['-m', 'gpt-b', '-c', 'model_reasoning_effort=low']);
});

test('launch: overprint MCP is pre-approved, and its token is only in the environment', () => {
  const mcp = { url: 'http://127.0.0.1:7421/mcp', tokenEnv: 'OVERPRINT_MCP_TOKEN', token: 'secret-token-value' };
  const c = launch(def('claude'), { mcp, resume: 's1' });
  assert.deepEqual(c.extra.slice(-2), ['--mcp-config={mcpfile}', '--allowedTools=mcp__overprint']);
  assert.deepEqual(JSON.parse(c.mcpConfig!).mcpServers.overprint, { type: 'http', url: mcp.url, headers: { Authorization: 'Bearer ${OVERPRINT_MCP_TOKEN}' }, alwaysLoad: true });
  assert.equal(c.resume, 's1');
  const x = launch(def('codex'), { mcp });
  assert.deepEqual(x.extra.slice(-6), ['-c', 'mcp_servers.overprint.url=http://127.0.0.1:7421/mcp', '-c', 'mcp_servers.overprint.bearer_token_env_var=OVERPRINT_MCP_TOKEN', '-c', 'mcp_servers.overprint.default_tools_approval_mode=approve']);
  for (const l of [c, x]) {
    assert.deepEqual(l.env, { OVERPRINT_MCP_TOKEN: 'secret-token-value' });
    assert.ok(!JSON.stringify([l.template, l.extra, l.mcpConfig]).includes(mcp.token));
  }
  assert.equal(launch(def('aider'), { mcp }).env, undefined); // no MCP support: nothing to leak
});

test('a hub whose port is taken says so instead of ending the app', async () => {
  const other = createServer(); await new Promise<void>(ok => other.listen(0, '127.0.0.1', () => ok()));
  const port = (other.address() as any).port;
  await assert.rejects(createRoomHub({ dataDir: mkdtempSync(join(tmpdir(), 'hub-')), port, host: '127.0.0.1' }), { code: 'EADDRINUSE' });
  other.close();
});

test('a connection whose other side went silent is hung up; a quiet one that answers stays', async () => {
  const { hangUpWhenSilent } = await import('../src/room/wire.ts'), { WebSocketServer, WebSocket } = await import('ws');
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1', autoPong: false });
  await new Promise(r => wss.once('listening', r));
  const url = `ws://127.0.0.1:${(wss.address() as any).port}`;
  wss.on('connection', (ws, req) => { if (req.url === '/answers') ws.on('ping', () => ws.pong()); });
  const open = (path: string) => { const ws = new WebSocket(url + path); hangUpWhenSilent(ws, 20); return ws; };
  const quiet = open('/answers'), gone = open('/silent'), t = Date.now();
  try {
    await new Promise(r => gone.once('close', r));
    assert.ok(Date.now() - t < 5000);
    await new Promise(r => setTimeout(r, 200));
    assert.equal(quiet.readyState, WebSocket.OPEN);
  } finally { quiet.terminate(); for (const c of wss.clients) c.terminate(); wss.close(); }
});
