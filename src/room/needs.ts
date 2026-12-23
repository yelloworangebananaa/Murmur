// What the setup wizard installs besides the agent CLIs: Ollama with a model that fits this computer, and Tailscale.
// Every step runs from the app. Nothing here needs a terminal, and system installers ask for the password themselves.
import { existsSync } from 'node:fs';
import { homedir, networkInterfaces, totalmem, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { WIN } from '../claude.ts';
import { DOWNLOAD_MS, launch, which, type Setup } from './clis.ts';

const MAC = process.platform === 'darwin', LINUX = !WIN && !MAC;
const OLLAMA = 'http://127.0.0.1:11434', CONTEXT = 32_768; // agents need room for tools and files; Ollama's own default is far smaller
export type Needs = { os: string; ram: number; ollama: { installed: boolean; running: boolean; canInstall: boolean }; model: { name: string; from: string; gb: number; ready: boolean }; tailscale: { installed: boolean; connected: boolean; canInstall: boolean } };

// The largest coding model with tool support that leaves the computer usable. Sizes: Ollama registry, 2026-12-22.
export function modelFor(gb: number) {
  gb = Math.round(gb); // a "16 GB" computer reports a little less; everyone who asks must get the same model
  const [from, size] = gb >= 36 ? ['qwen3.6:27b', 17.8] as const : gb >= 15 ? ['qwen3.5:9b', 6.6] as const : ['qwen3.5:4b', 3.3] as const;
  return { name: `overprint-${from.replace(':', '-')}`, from, gb: size };
}
export const isTailscale = (a: string) => { const [x, y] = a.split('.').map(Number); return x === 100 && y >= 64 && y < 128; };
const onTailnet = () => Object.values(networkInterfaces()).flat().some(i => i?.family === 'IPv4' && isTailscale(i.address));

const has = (...paths: (string | undefined)[]) => paths.find(p => p && existsSync(p));
const apps = (name: string) => [`/Applications/${name}.app`, join(homedir(), 'Applications', `${name}.app`)];
const ollamaApp = () => MAC ? has(...apps('Ollama')) : WIN ? has(process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama app.exe')) : undefined;
const tailscaleApp = () => MAC ? has(...apps('Tailscale')) : WIN ? has(process.env.ProgramFiles && join(process.env.ProgramFiles, 'Tailscale', 'tailscale-ipn.exe')) : which('tailscale');

async function models(): Promise<string[] | null> {
  try { const r = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(1500) }); return ((await r.json()) as any).models.map((m: any) => String(m.name).replace(/:latest$/, '')); } catch { return null; }
}
export async function needs(): Promise<Needs> {
  const have = await models(), ram = Math.round(totalmem() / 2 ** 30), m = modelFor(ram), admin = !LINUX || !!(which('pkexec') && which('curl'));
  return { os: process.platform, ram, ollama: { installed: !!(have || ollamaApp() || which('ollama')), running: !!have, canInstall: admin },
    model: { ...m, ready: !!have?.includes(m.name) }, tailscale: { installed: !!tailscaleApp(), connected: onTailnet(), canInstall: admin } };
}

// ---- the installers ----
const sh = (script: string) => ['bash', '-c', `set -eo pipefail; ${script}`];
const ps = (script: string) => ['powershell', '-NoProfile', '-ExecutionPolicy', 'ByPass', '-c', `$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; ${script}`];
const quoted = (p: string) => `'${p.replaceAll("'", "''")}'`; // PowerShell

export function ollamaSteps(app = ollamaApp()): string[] {
  if (MAC) return app ? ['open', '-g', app, '--args', 'hidden'] // -g: stay behind Overprint
    // Ollama's own script stops at a sudo question that nobody can answer here. This is the same download without it.
    : sh(`t=$(mktemp -d); trap 'rm -rf "$t"' EXIT; echo 'Downloading Ollama'; curl -fL --progress-bar -o "$t/ollama.zip" https://ollama.com/download/Ollama-darwin.zip; d=/Applications; [ -w "$d" ] || { d="$HOME/Applications"; mkdir -p "$d"; }; ditto -xk "$t/ollama.zip" "$t"; mv "$t/Ollama.app" "$d/"; open -g "$d/Ollama.app" --args hidden`);
  if (WIN) return ps(app ? `Start-Process ${quoted(app)} -ArgumentList hidden` : 'irm https://ollama.com/install.ps1 | iex');
  return which('ollama') ? ['pkexec', 'systemctl', 'start', 'ollama'] : ['pkexec', 'bash', '-c', 'set -o pipefail; curl -fsSL https://ollama.com/install.sh | sh'];
}
export function tailscaleSteps(app = tailscaleApp(), user = userInfo().username): string[] {
  if (MAC) return app ? ['open', app]
    : sh(`t=$(mktemp -d); echo 'Downloading Tailscale'; curl -fL --progress-bar -o "$t/Tailscale.pkg" https://pkgs.tailscale.com/stable/Tailscale-latest-macos.pkg; echo 'Follow the Tailscale installer that just opened'; open -W "$t/Tailscale.pkg"; rm -rf "$t"; open -a Tailscale`);
  if (WIN) return ps(app ? `Start-Process ${quoted(app)}`
    : `$f = Join-Path $env:TEMP 'tailscale-setup.exe'; 'Downloading Tailscale'; irm https://pkgs.tailscale.com/stable/tailscale-setup-latest.exe -OutFile $f; 'Follow the Tailscale installer that just opened'; $p = Start-Process $f -PassThru; $p.WaitForExit(); Remove-Item $f -ErrorAction SilentlyContinue`);
  if (!/^[a-z_][a-z0-9_.-]*$/i.test(user)) user = 'root';
  return ['pkexec', 'bash', '-c', `set -o pipefail; command -v tailscale >/dev/null || curl -fsSL https://tailscale.com/install.sh | sh; tailscale up --operator=${user}`]; // prints the login link
}

// Opening the app is not enough: it can be logged in but switched off. Its own command switches it on, and prints a login link
// when it needs one. On Linux the step above already did this.
function tailscaleUp(app = tailscaleApp()) {
  if (!app || LINUX) return null;
  return [MAC ? join(app, 'Contents', 'MacOS', 'Tailscale') : join(dirname(app), 'tailscale.exe'), 'up'];
}

// Waits until `ok` is true; checks every second.
async function until(ok: () => Promise<boolean> | boolean, ms: number, on: AbortSignal) {
  for (const end = Date.now() + ms; Date.now() < end && !on.aborted; await new Promise(r => setTimeout(r, 1000))) if (await ok()) return true;
  return false;
}
// Downloads the model through Ollama, then saves a copy of its settings with a context large enough for agents.
export async function pullModel(m: { name: string; from: string }, onLine: (l: string) => void, signal: AbortSignal, at = OLLAMA) {
  const post = async (path: string, body: object, each: (x: any) => void) => {
    const r = await fetch(at + path, { method: 'POST', body: JSON.stringify(body), signal });
    if (!r.ok || !r.body) throw new Error(((await r.json().catch(() => ({}))) as any).error || `Ollama answered ${r.status}`);
    let rest = '';
    const line = (l: string) => { if (!l.trim()) return; const x = JSON.parse(l); if (x.error) throw new Error(x.error); each(x); };
    for await (const c of r.body.pipeThrough(new TextDecoderStream())) { const all = (rest + c).split('\n'); rest = all.pop()!; all.forEach(line); }
    line(rest);
  };
  let shown = '';
  await post('/api/pull', { model: m.from }, x => {
    const text = x.total > 1e8 ? `Downloading ${m.from}: ${Math.floor(100 * (x.completed ?? 0) / x.total)}% of ${(x.total / 1e9).toFixed(1)} GB` : '';
    if (text && text !== shown) onLine(shown = text);
  });
  onLine('Getting it ready');
  await post('/api/create', { model: m.name, from: m.from, parameters: { num_ctx: CONTEXT } }, () => {});
}

// Runs `up` until this computer is connected. Right after an install the service is not there yet, so a failure is tried again,
// and the person can also log in from Tailscale's own window.
async function connectTailscale(up: string[] | null, online: () => boolean, onLine: (l: string) => void, on: AbortSignal) {
  let run: Setup | null = null, problem = '';
  const start = () => {
    // Without TAILSCALE_BE_CLI the Mac program tries to open its window when there is no terminal.
    const r = run = launch('Tailscale', up!, { TAILSCALE_BE_CLI: '1' }, true, l => { if (l.includes('https://')) onLine(l); }, async () => ({ ok: true }), DOWNLOAD_MS);
    r.done.then(x => { problem = x.error ?? ''; run = null; });
  };
  const ok = await until(() => { if (online()) return true; if (up && !run) start(); return false; }, 10 * 60_000, on);
  const why = problem; // stopping it below reports a "cancelled" of its own
  (run as Setup | null)?.stop();
  return ok ? { ok } : { ok, error: `Tailscale is installed, but this computer is not connected to it yet${why && `: ${why}`}` };
}

const TAILSCALE = { online: onTailnet, app: () => tailscaleApp(), steps: () => tailscaleSteps(), up: () => tailscaleUp() };
export function runNeed(what: string, onLine: (line: string) => void, tail: { online(): boolean; app(): string | undefined; steps(): string[]; up(): string[] | null } = TAILSCALE): Setup {
  const stop = new AbortController(), on = stop.signal;
  const work = async (): Promise<{ ok: boolean; error?: string }> => {
    if (what === 'model') {
      if (!await models()) return { ok: false, error: 'Ollama is not running' };
      await pullModel(modelFor(totalmem() / 2 ** 30), onLine, on);
      return { ok: true };
    }
    const ollama = what === 'ollama', label = ollama ? 'Ollama' : 'Tailscale';
    if (ollama ? await models() : tail.online()) return { ok: true };
    const run = launch(label, ollama ? ollamaSteps() : tail.steps(), {}, true, onLine, async () => ({ ok: true }), DOWNLOAD_MS);
    on.addEventListener('abort', () => run.stop());
    const r = await run.done;
    if (!r.ok) return r;
    if (ollama) return await until(async () => !!await models(), 60_000, on) ? { ok: true } : { ok: false, error: 'Ollama is installed but did not start. Open it once, then try again' };
    if (!tail.app()) return { ok: false, error: 'Tailscale was not installed' };
    onLine('Connecting to Tailscale. If it asks you to log in, do that');
    return connectTailscale(tail.up(), tail.online, onLine, on);
  };
  if (!['ollama', 'model', 'tailscale'].includes(what)) return { done: Promise.resolve({ ok: false, error: 'unknown setup step' }), stop() {} };
  return { done: work().catch(e => ({ ok: false, error: e.message })).then(r => on.aborted ? { ok: false, error: 'cancelled' } : r), stop: () => stop.abort() };
}
