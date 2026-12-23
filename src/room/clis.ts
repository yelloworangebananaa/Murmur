// The agent CLIs on this computer: where they are, whether they are logged in, and setting them up without a terminal.
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { WIN, lines, spawnChild } from '../claude.ts';
import { redact, sanitize } from '../shared.ts';
import { ANSI } from './agent.ts';

export type CliStatus = { cli: string; label: string; installed: boolean; version?: string; loggedIn: boolean | null; canInstall: boolean; installUrl: string };
type Cli = { label: string; url: string; sh?: string; ps?: string; env?: Record<string, string>; login?: string[]; status?: string[]; loggedIn?: (out: string, ok: boolean) => boolean | null };

// Official one-line installers, from each CLI's own docs (checked 2026-12-22). Listed only when they need no Node, npm,
// sudo or terminal: Gemini's docs offer npm and Homebrew only, and OpenCode's script does not run in PowerShell.
const CLIS: Record<string, Cli> = {
  claude: { label: 'Claude Code', url: 'https://code.claude.com/docs/en/setup',
    sh: 'curl -fsSL https://claude.ai/install.sh | bash', ps: 'irm https://claude.ai/install.ps1 | iex',
    login: ['auth', 'login'], status: ['auth', 'status'],
    loggedIn: out => { try { const v = JSON.parse(out).loggedIn; return typeof v === 'boolean' ? v : null; } catch { return null; } } },
  codex: { label: 'Codex', url: 'https://developers.openai.com/codex/cli',
    sh: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh', ps: 'irm https://chatgpt.com/codex/install.ps1 | iex', env: { CODEX_NON_INTERACTIVE: '1' },
    login: ['login'], status: ['login', 'status'], loggedIn: (out, ok) => (/not logged in/i.test(out) ? false : ok ? true : null) },
  gemini: { label: 'Gemini CLI', url: 'https://github.com/google-gemini/gemini-cli#-installation' },
  opencode: { label: 'OpenCode', url: 'https://opencode.ai/docs/', sh: 'curl -fsSL https://opencode.ai/v2/install | bash' },
  aider: { label: 'Aider', url: 'https://aider.chat/docs/install.html', sh: 'curl -LsSf https://aider.chat/install.sh | sh', ps: 'irm https://aider.chat/install.ps1 | iex' },
};
const CHECK_MS = 8000, SHELL_MS = 8000, SETUP_MS = 15 * 60_000;
export const DOWNLOAD_MS = 3 * 3600_000; // Ollama is a 2 GB download; the person can always skip it

// ---- PATH ----
const isFile = (p: string) => { try { return statSync(p).isFile(); } catch { return false; } };
export function which(name: string) {
  const exts = WIN ? (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';') : [''];
  return (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).flatMap(d => exts.map(e => join(d, name + e))).find(isFile);
}
// Where the installers above and the usual package managers put programs.
const knownDirs = () => [join(homedir(), '.local', 'bin'), join(homedir(), '.opencode', 'bin'),
  ...(WIN ? [process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin'), process.env.APPDATA && join(process.env.APPDATA, 'npm')] : ['/opt/homebrew/bin', '/usr/local/bin'])]
  .filter((d): d is string => !!d && existsSync(d));
const mergePath = (first: string[]) => { process.env.PATH = [...new Set([...first.filter(isAbsolute), ...(process.env.PATH ?? '').split(delimiter), ...knownDirs()])].filter(Boolean).join(delimiter); };

// An app opened from Finder or a desktop menu gets a bare PATH, without the folders the person's shell adds.
export async function fixPath(): Promise<void> {
  let found: string[] = [];
  try {
    if (!WIN) {
      const { out } = await run([process.env.SHELL || '/bin/sh', '-ilc', 'echo __OVERPRINT__; printenv PATH; echo __OVERPRINT__'], SHELL_MS);
      found = out.split('__OVERPRINT__')[1]?.trim().split(delimiter) ?? [];
    }
  } catch {}
  mergePath(found);
}

// ---- status ----
// Output of one short command, never waiting longer than `ms`.
function run(argv: string[], ms: number): Promise<{ ok: boolean; out: string }> {
  return new Promise(done => {
    let out = '', err = '';
    const c = spawnChild(argv, { cwd: homedir(), env: { ...process.env, NO_COLOR: '1' } }, {
      out: s => { out = (out + s).slice(-20_000); }, err: s => { err = (err + s).slice(-20_000); }, error: () => {},
      close: code => { clearTimeout(t); done({ ok: code === 0, out: out || err }); },
    });
    const t = setTimeout(() => { c.kill(); done({ ok: false, out: '' }); }, ms);
    c.end();
  });
}
async function loggedIn(cli: string): Promise<boolean | null> {
  const c = CLIS[cli];
  if (!c.status || !c.loggedIn) return null;
  const r = await run([cli, ...c.status], CHECK_MS);
  return c.loggedIn(r.out, r.ok);
}
const installer = (c: Cli) => (WIN ? c.ps && ['powershell', '-ExecutionPolicy', 'ByPass', '-c', c.ps]
  : c.sh && which('curl') ? ['bash', '-c', `set -o pipefail; ${c.sh}`] : undefined); // pipefail: a failed download is a failure

export const cliStatus = (): Promise<CliStatus[]> => Promise.all(Object.entries(CLIS).map(async ([cli, c]) => {
  const base = { cli, label: c.label, canInstall: !!installer(c), installUrl: c.url };
  if (!which(cli)) return { ...base, installed: false, loggedIn: null };
  const [v, login] = await Promise.all([run([cli, '--version'], CHECK_MS), loggedIn(cli)]);
  const version = v.ok ? /\d+\.\d+[\w.-]*/.exec(v.out)?.[0] : undefined;
  return { ...base, installed: true, ...(version && { version }), loggedIn: login };
}));

// ---- setup ----
export type Setup = { done: Promise<{ ok: boolean; error?: string }>; stop(): void };
export function runSetup(cli: string, what: 'install' | 'login', onLine: (line: string) => void): Setup {
  const c = Object.hasOwn(CLIS, cli) ? CLIS[cli] : undefined;
  const no = (error: string) => ({ done: Promise.resolve({ ok: false, error }), stop() {} });
  if (!c || (what !== 'install' && what !== 'login')) return no('unknown agent');
  const argv = what === 'install' ? installer(c) : c.login && [cli, ...c.login];
  if (!argv) return no(what === 'install' ? `${c.label} cannot be installed from here. Follow ${c.url}` : `${c.label} has no login that works from here. Follow ${c.url}`);
  if (what === 'login' && !which(cli)) return no(`${c.label} is not installed yet`);

  // The exit code alone is not proof: check that the CLI is really there, or really logged in.
  // Login keeps stdin open: some CLIs also wait there for a pasted code and give up at end of input.
  return launch(`${c.label} ${what}`, argv, c.env ?? {}, what === 'install', onLine, async () => {
    if (what === 'install') { mergePath([]); return which(cli) ? { ok: true } : { ok: false, error: `The installer finished, but ${c.label} was not found. Follow ${c.url}` }; }
    return (await loggedIn(cli)) === false ? { ok: false, error: `${c.label} is still not logged in` } : { ok: true };
  });
}

// Runs one installer or login, reports its output line by line, and asks `check` whether it worked.
export function launch(label: string, argv: string[], env: Record<string, string>, closeInput: boolean, onLine: (line: string) => void, check: () => Promise<{ ok: boolean; error?: string }>, ms = SETUP_MS): Setup {
  let cancelled = false, late = false, last = '';
  const show = (l: string) => {
    // A progress bar redraws its line with \r: only the final state is worth showing.
    const t = redact(sanitize(l.replace(ANSI, '').split('\r').findLast(x => x.trim()) ?? '', 2000)).trim();
    if (t) onLine(last = t);
  };
  const outs = lines(show), errs = lines(show);
  let failure: string | undefined, code: number | null = null;
  const child = spawnChild(argv, { cwd: homedir(), env: { ...process.env, ...env, NO_COLOR: '1' } }, {
    out: s => outs.push(s), err: s => errs.push(s),
    error: e => { failure = e.message; },
    close: x => { outs.end(); errs.end(); code = x; },
  });
  if (closeInput) child.end();
  // Do not wait for the pipes after a stop: a helper the installer left running can hold them open.
  let quit = () => {};
  const ended = new Promise<void>(r => { quit = () => { child.kill(); r(); }; });
  const t = setTimeout(() => { late = true; quit(); }, ms);
  const done = Promise.race([child.exited, ended]).then(async () => {
    clearTimeout(t);
    if (cancelled) return { ok: false, error: 'cancelled' };
    if (late) return { ok: false, error: `${label} took too long` };
    if (failure || code !== 0) return { ok: false, error: failure ?? (last || `${label} failed`) };
    return check();
  });
  return { done, stop: () => { cancelled = true; quit(); } };
}
