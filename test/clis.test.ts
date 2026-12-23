// CLI setup with fake programs on a temp PATH and a temp HOME: no real installer, login or shell profile runs here.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { cliStatus, DOWNLOAD_MS, fixPath, launch, runSetup } from '../src/room/clis.ts';

const skip = process.platform === 'win32' && 'fake programs are sh scripts';
const saved = { ...process.env };
let home: string, bin: string;
const fake = (name: string, body: string, dir = bin) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`); chmodSync(join(dir, name), 0o755); };
const setup = async (cli: string, what: any) => { const out: string[] = []; const r = await runSetup(cli, what, l => out.push(l)).done; return { ...r, out }; };
const find = async (cli: string) => (await cliStatus()).find(c => c.cli === cli)!;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'overprint-clis-')); bin = join(home, 'fakebin'); mkdirSync(bin);
  process.env.HOME = home; process.env.PATH = [bin, '/usr/bin', '/bin'].join(delimiter);
});
afterEach(() => { for (const k of ['HOME', 'PATH', 'SHELL']) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });

test('fixPath adds the login shell\'s folders, ignores profile noise, and drops relative ones', { skip }, async () => {
  fake('sh1', `echo "welcome!"; export PATH="/opt/fake/bin:.:$PATH"; eval "$2"`);
  process.env.SHELL = join(bin, 'sh1');
  await fixPath();
  const p = process.env.PATH!.split(delimiter);
  assert.equal(p[0], '/opt/fake/bin');
  assert.ok(p.includes(bin) && !p.includes('.') && !p.some(x => x.includes('welcome')));
  assert.equal(new Set(p).size, p.length);
});

test('fixPath survives a broken or missing shell and still finds the usual folders', { skip }, async () => {
  mkdirSync(join(home, '.local', 'bin'), { recursive: true });
  for (const sh of [join(bin, 'nope'), '/usr/bin/false']) {
    process.env.SHELL = sh;
    await fixPath();
    assert.ok(process.env.PATH!.startsWith(bin) && process.env.PATH!.split(delimiter).includes(join(home, '.local', 'bin')));
  }
});

test('cliStatus: installed, version and login state per CLI', { skip }, async () => {
  fake('claude', `[ "$1" = --version ] && echo "2.1.356 (Claude Code)" || { echo '{"loggedIn": false}'; exit 1; }`);
  fake('codex', `[ "$1" = --version ] && echo "codex-cli 0.177.4" || echo "Logged in using ChatGPT" >&2`);
  fake('aider', 'exit 3');
  const s = Object.fromEntries((await cliStatus()).map(c => [c.cli, c]));
  assert.deepEqual(Object.keys(s), ['claude', 'codex', 'gemini', 'opencode', 'aider']);
  assert.deepEqual([s.claude.installed, s.claude.version, s.claude.loggedIn], [true, '2.1.356', false]);
  assert.deepEqual([s.codex.installed, s.codex.version, s.codex.loggedIn], [true, '0.177.4', true]);
  assert.deepEqual([s.aider.installed, s.aider.version, s.aider.loggedIn], [true, undefined, null]);
  assert.equal(s.opencode.installed, false);
  assert.deepEqual([s.gemini.canInstall, s.claude.canInstall], [false, true]); // Gemini needs npm or Homebrew
  assert.ok(Object.values(s).every(c => c.installUrl.startsWith('https://')));
  fake('codex', 'echo "Not logged in"; exit 1');
  assert.equal((await find('codex')).loggedIn, false);
  fake('codex', 'echo "node: not found" >&2; exit 127');
  assert.equal((await find('codex')).loggedIn, null);
});

test('install runs the official script, cleans its output, and checks that the CLI is there', { skip }, async () => {
  // Fake curl: "downloads" a script that installs a fake claude.
  fake('curl', `echo "$@" > "$HOME/curl.args"; cat <<'S'
printf '\\033[32mDownloading\\033[0m\\n10%%\\r50%%\\r100%%\\n'
echo "API_TOKEN=abcdef123456" >&2
mkdir -p "$HOME/.local/bin"; printf '#!/bin/sh\\necho 9.9.9\\n' > "$HOME/.local/bin/claude"; chmod +x "$HOME/.local/bin/claude"
S`);
  const r = await setup('claude', 'install');
  assert.deepEqual([r.ok, r.error], [true, undefined]);
  assert.deepEqual(r.out.toSorted(), ['100%', 'API_TOKEN=[REDACTED]', 'Downloading']);
  assert.equal((await find('claude')).version, '9.9.9');
});

test('install fails when the download fails or nothing was installed', { skip }, async () => { // aider: the one CLI a developer's Homebrew folder is least likely to have
  fake('curl', 'echo "curl: (6) could not resolve host" >&2; exit 6');
  assert.deepEqual(await setup('aider', 'install'), { ok: false, error: 'curl: (6) could not resolve host', out: ['curl: (6) could not resolve host'] });
  fake('curl', 'echo "echo all good"');
  const r = await setup('aider', 'install');
  assert.equal(r.ok, false);
  assert.match(r.error!, /was not found/);
});

test('login uses the CLI\'s own command, shows its link, and trusts only the status afterwards', { skip }, async () => {
  const url = 'https://claude.ai/oauth/authorize?code=true&state=abc_DEF&code_challenge=xyz';
  fake('claude', `if [ "$2" = status ]; then [ -f "$HOME/in" ] && echo '{"loggedIn":true}' || echo '{"loggedIn":false}'; else echo "$@"; echo "Open ${url}"; [ -f "$HOME/deny" ] || touch "$HOME/in"; fi`);
  assert.deepEqual(await setup('claude', 'login'), { ok: true, out: ['auth login', `Open ${url}`] });
  fake('codex', 'if [ "$2" = status ]; then echo "Not logged in"; exit 1; fi; echo "$@"');
  assert.deepEqual(await setup('codex', 'login'), { ok: false, error: 'Codex is still not logged in', out: ['login'] });
});

test('setup refuses what it cannot do, and stop() ends it', { skip }, async () => {
  assert.match((await setup('gemini', 'install')).error!, /cannot be installed from here/);
  assert.match((await setup('aider', 'login')).error!, /no login/);
  assert.match((await setup('claude', 'login')).error!, /not installed/);
  for (const [cli, what] of [['toString', 'install'], ['claude', 'logout']]) assert.equal((await setup(cli, what)).error, 'unknown agent');
  fake('codex', 'echo waiting; sleep 30; touch "$HOME/finished"');
  let up = () => {};
  const started = new Promise<void>(r => { up = r; }), s = runSetup('codex', 'login', () => up());
  await started;
  s.stop();
  assert.deepEqual(await s.done, { ok: false, error: 'cancelled' });
  assert.equal(existsSync(join(home, 'finished')), false);
});

test('a large download gets more time than a login', { skip }, async () => {
  assert.ok(DOWNLOAD_MS / 1000 > 2.1e9 / (2e6 / 8), 'the 2.1 GB Ollama installer at 2 Mbit/s');
  const r = await launch('Ollama', ['sleep', '30'], {}, true, () => {}, async () => ({ ok: true }), 50).done;
  assert.deepEqual(r, { ok: false, error: 'Ollama took too long' });
});
