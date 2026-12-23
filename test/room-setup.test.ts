// Setting up this computer: what is missing, the order, and what happens when a step fails, is skipped or is retried.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSetup, plan, type Job } from '../src/room/setup.ts';
import { KINDS, hasTools, kindList } from '../src/room/kinds.ts';
import { inviteLink, readInvite } from '../src/room/invite.ts';
import { scrub } from '../src/room/api.ts';
import type { Needs } from '../src/room/needs.ts';

const cli = (id: string, x = {}) => ({ cli: id, label: id.toUpperCase(), installed: false, loggedIn: null, ready: false, canInstall: true, canLogin: true, installUrl: '', ...x });
const none = (): Needs => ({ os: 'darwin', ram: 16, ollama: { installed: false, running: false, canInstall: true }, model: { name: 'm', from: 'm:1', gb: 1, ready: false, url: 'u' }, tailscale: { installed: false, connected: false, canInstall: true } });
const tick = () => new Promise(r => setTimeout(r, 5));

function setup(n = none(), clis = [cli('claude'), cli('codex', { installed: true, loggedIn: true, ready: true })]) {
  const runs: { id: string; line(l: string): void; end(r: { ok: boolean; error?: string }): Promise<unknown>; stopped: boolean }[] = [], done: string[] = [], sent: Job[][] = [];
  const run = (id: string, line: (l: string) => void) => {
    let end!: (r: any) => void;
    const r = { id, line, end: (x: any) => { end(x); return tick(); }, stopped: false };
    runs.push(r);
    return { done: new Promise<any>(ok => { end = ok; }), stop() { r.stopped = true; end({ ok: false, error: 'cancelled' }); } };
  };
  const s = createSetup({ changed: j => sent.push(j), done: id => { done.push(id); },
    clis: async () => ({ cliStatus: async () => clis, fixPath: async () => {}, runSetup: (c: string, what: string, line: any) => run(`${c}:${what}`, line) }) as any,
    needs: async () => ({ needs: async () => n, runNeed: (id: string, line: any) => run(id, line) }) as any, door: line => run('door', line) });
  return { s, runs, done, sent, states: () => s.jobs().map(j => `${j.id} ${j.state}`) };
}

test('setup: only what is missing is planned, in an order that works', () => {
  const ids = (want: string[], n = none(), clis = [cli('claude'), cli('codex', { installed: true }), cli('aider', { canLogin: false })]) => plan(want, clis, n).map(s => s.id);
  assert.deepEqual(ids(['local', 'claude', 'codex', 'aider', 'tailscale', 'nonsense']), ['claude:install', 'claude:login', 'codex:login', 'aider:install', 'tailscale', 'ollama', 'model']);
  const n = none(); n.ollama.running = n.tailscale.connected = true;
  assert.deepEqual(ids(['local', 'tailscale'], n), ['model']);
  assert.deepEqual(ids([], n), []);
});

test('setup: one step at a time; more can be added while it runs, but never twice; a login shows its page', async () => {
  const { s, runs, done, sent, states } = setup();
  assert.equal((await s.want(['claude', 'codex'])).length, 2);
  await tick();
  assert.deepEqual([runs.map(r => r.id), states()], [['claude:install'], ['claude:install busy', 'claude:login waiting']]);
  await s.want(['tailscale', 'claude']);
  assert.deepEqual(states(), ['claude:install busy', 'claude:login waiting', 'tailscale waiting']);
  runs[0].line('from https://claude.ai/install.sh');
  assert.equal(s.jobs()[0].page, undefined); // an installer's address is not a page to open
  await runs[0].end({ ok: true });
  runs[1].line('Open https://claude.ai/login?x=1 now');
  assert.equal(sent.at(-1)![1].page, 'https://claude.ai/login?x=1');
  await runs[1].end({ ok: true }); await runs[2].end({ ok: true });
  assert.deepEqual([states(), done], [['claude:install done', 'claude:login done', 'tailscale done'], ['claude:install', 'claude:login', 'tailscale']]);
  await s.want(['local']); await tick(); // a new list, without the finished steps
  assert.deepEqual(states(), ['ollama busy', 'model waiting']);
  s.close();
});

test('setup: the web address waits for no other step, and can be asked for again while the last one still ends', async () => {
  const { s, runs, states } = setup();
  await s.want(['claude']); await tick(); await s.want(['friends']); await tick();
  assert.deepEqual([runs.map(r => r.id), states()], [['claude:install', 'door'], ['claude:install busy', 'claude:login waiting', 'door busy']]);
  s.skip('door'); await s.want(['friends']); // the first one has not ended yet
  await tick(); await tick();
  assert.deepEqual([runs.map(r => [r.id, r.stopped]), states()[2]], [[['claude:install', false], ['door', true], ['door', false]], 'door busy']);
  await runs[2].end({ ok: true });
  assert.equal(states()[2], 'door done');
  s.close();
});

test('setup: a failure says what to do, holds back only what needs it, and a retry picks both up again', async () => {
  const { s, runs, states } = setup();
  await s.want(['claude', 'tailscale']); await tick();
  await runs[0].end({ ok: false, error: 'curl: (6) Could not resolve host: claude.ai' });
  assert.deepEqual(states(), ['claude:install failed', 'claude:login failed', 'tailscale busy']);
  assert.match(s.jobs()[0].line, /No internet connection/);
  assert.match(s.jobs()[0].raw!, /resolve host/);
  assert.equal(s.jobs()[1].line, 'Install CLAUDE first');
  s.skip('tailscale'); await tick();
  assert.deepEqual([runs[1].stopped, s.jobs()[2].line], [true, 'Skipped']);
  s.retry('claude:install'); await tick();
  assert.deepEqual(states(), ['claude:install busy', 'claude:login waiting', 'tailscale failed']);
  await runs[2].end({ ok: true }); await runs[3].end({ ok: true });
  assert.deepEqual(states(), ['claude:install done', 'claude:login done', 'tailscale failed']);
});

test('setup: a program installed by hand after its step failed can be logged in to; one still logged in skips the login', async () => {
  const claude: any = cli('claude'), { s, runs, states } = setup(none(), [claude]);
  await s.want(['claude', 'tailscale']); await tick();
  await runs[0].end({ ok: false, error: 'no' });
  claude.installed = true;
  await s.want(['claude']);
  assert.deepEqual(states(), ['tailscale busy', 'claude:login waiting']);
  claude.ready = true;
  await runs[1].end({ ok: true });
  assert.deepEqual([states(), runs.length], [['tailscale done', 'claude:login done'], 2]);
});

test('setup: a model that is already here is still made available to agents', async () => {
  const n = none(); n.ollama.running = n.model.ready = true;
  const { s, done } = setup(n);
  assert.deepEqual([await s.want(['local']), done], [[], ['model']]);
});

test('every agent kind is complete, and only kinds with tools count as having them', () => {
  for (const [id, k] of Object.entries(KINDS)) {
    assert.ok(k.label && k.command && k.settings.length && /^https:/.test(k.url), id);
    assert.equal(!!k.login, !!k.status && !!k.loggedIn, `${id}: a login needs a way to check it`);
    if (k.tools) assert.doesNotMatch(JSON.stringify(k.tools({ url: 'u', tokenEnv: 'E', token: 'SECRET' })), /SECRET/, `${id}: the token must not reach the command line`);
  }
  assert.deepEqual([hasTools('api'), hasTools('claude'), hasTools('gemini'), hasTools('constructor')], [true, true, false, false]);
  assert.equal(kindList().find(k => k.cli === 'claude')!.name, 'Claude');
});

test('an invite survives the round trip; anything else is refused', () => {
  const link = inviteLink('http://100.64.1.2:7341', 'abc', 'k-_1');
  assert.deepEqual(readInvite(` ${link}\n`), { hubUrl: 'http://100.64.1.2:7341', roomId: 'abc', key: 'k-_1', link });
  assert.equal(readInvite(link.replace('#', '?fbclid=1#'))!.link, link);
  assert.equal(readInvite(inviteLink('https://mac.tail1.ts.net', 'abc', 'k'))!.hubUrl, 'https://mac.tail1.ts.net');
  for (const bad of ['', null, 'hello', link.replace('#', '?'), link.replace('http', 'file'), link.replace('100', 'a:b@100'), `${link}&x=1`, link.replace('/r/', '/x/r/')]) assert.equal(readInvite(bad), null, String(bad));
});

test('a very short key is not hidden, because that would damage the text around it', () => {
  assert.equal(scrub('fix the x axis', 'x'), 'fix the x axis');
  assert.equal(scrub('bad key sk-123456', 'sk-123456'), 'bad key [key]');
});
