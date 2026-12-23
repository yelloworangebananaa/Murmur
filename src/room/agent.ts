// Runs one turn of any agent CLI in the shared folder. Claude's stream-json and Codex's --json are parsed for
// text, tool steps and the session id; every other CLI's stdout is relayed as plain text.
import { writeFileSync, mkdirSync, mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { parse as shParse } from 'shell-quote';
import { parseLine } from '../shared.ts';
import { claudeLive, type OnLive } from './live.ts';
import { kindOf, type Mcp } from './kinds.ts';
import { WIN, okModel, okEffort, sessionOf, jsonLines, spawnChild, type Child } from '../claude.ts';
export { okModel, okEffort };

// ---- model + effort for claude and codex ----
// Claude: aliases always track the newest model; full ids pin one. Any other id can be typed in.
const CLAUDE_MODELS = [['fable', 'Fable (latest)'], ['opus', 'Opus (latest)'], ['sonnet', 'Sonnet (latest)'], ['haiku', 'Haiku (latest)'],
  ['claude-fable-5-2', 'Fable 5.2'], ['claude-opus-5-6', 'Opus 5.6'], ['claude-sonnet-5-6', 'Sonnet 5.6'], ['claude-haiku-5-5', 'Haiku 5.5']];
const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']; // `claude --help`, --effort

const codexHome = () => process.env.CODEX_HOME ?? join(homedir(), '.codex');
function codexConfig(): { model?: string; effort?: string } {
  try {
    const top = readFileSync(join(codexHome(), 'config.toml'), 'utf8').split(/^\[/m)[0];
    return { model: /^\s*model\s*=\s*"([^"]+)"/m.exec(top)?.[1], effort: /^\s*model_reasoning_effort\s*=\s*"([^"]+)"/m.exec(top)?.[1] };
  } catch { return {}; }
}
// Codex keeps the models your account can use (with their effort levels) in ~/.codex/models_cache.json.
export function modelOptions() {
  let codex: { id: string; label: string; efforts: string[]; defaultEffort?: string; hidden: boolean }[] = [];
  const { model: cfgModel, effort: cfgEffort } = codexConfig();
  try {
    codex = JSON.parse(readFileSync(join(codexHome(), 'models_cache.json'), 'utf8')).models.filter((m: any) => okModel(m.slug)).map((m: any) => ({
      id: m.slug, label: m.display_name || m.slug, efforts: (m.supported_reasoning_levels ?? []).map((l: any) => l.effort).filter(okEffort),
      defaultEffort: m.default_reasoning_level, hidden: m.visibility === 'hide' }));
  } catch {}
  return {
    claude: { models: CLAUDE_MODELS.map(([id, label]) => ({ id, label, efforts: CLAUDE_EFFORTS })), efforts: CLAUDE_EFFORTS },
    codex: { models: codex, efforts: [...new Set(codex.flatMap(m => m.efforts))], configModel: cfgModel, configEffort: cfgEffort,
      configModelMissing: !!cfgModel && codex.length > 0 && !codex.some(m => m.id === cfgModel) },
  };
}
// Flags for the model and effort of an agent, if both are names we would pass on.
const modelArgs = (cli: string, model?: string, effort?: string) => kindOf(cli)?.pick?.(okModel(model) ? model : undefined, okEffort(effort) ? effort : undefined) ?? [];

export type AgentLaunch = { cli: string; cmd: string; model?: string; effort?: string; fullAccess?: boolean };
export type Launch = { template: string; extra: string[]; env?: Record<string, string>; mcpConfig?: string; resume?: string };
// A known CLI always runs with today's command (an older saved one could carry e.g. --yolo); custom commands run as typed.
// The result spreads into runTurn(). `mcp` is ignored for CLIs without MCP support here.
export function launch(a: AgentLaunch, o: { mcp?: Mcp; resume?: string } = {}): Launch {
  const kind = kindOf(a.cli), full = !!a.fullAccess, mcp = o.mcp && kind?.tools?.(o.mcp);
  // Codex runs without the owner's config.toml, so its default model and effort are passed along.
  const cfg = a.cli === 'codex' ? codexConfig() : {};
  const env = { ...kind?.access.env?.(full), ...(mcp && { [o.mcp!.tokenEnv]: o.mcp!.token }) };
  return { template: kind?.command ?? a.cmd, env: Object.keys(env).length ? env : undefined,
    extra: [...modelArgs(a.cli, a.model || cfg.model, a.effort || cfg.effort), ...(kind?.access[full ? 'full' : 'off'] ?? []), ...(kind?.isolate ?? []), ...(mcp?.extra ?? [])],
    ...(mcp?.mcpConfig && { mcpConfig: mcp.mcpConfig }), ...(o.resume && { resume: o.resume }) };
}
export type Out = (kind: 'agent' | 'tool' | 'error', text: string, path?: string) => void; // path: the file a tool step is about
export const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const TURN_MS = 20 * 60_000;
const okSession = (s: unknown): s is string => typeof s === 'string' && /^\w[\w-]{0,99}$/.test(s); // never a flag

const toolStep = (name: string, i: any): Parameters<Out> => {
  const what = i?.file_path ?? i?.path ?? i?.command ?? i?.pattern ?? i?.url ?? i?.description ?? '';
  const path = i?.file_path ?? i?.path, text = `${name} ${String(what).split('\n')[0].slice(0, 200)}`.trim();
  return typeof path === 'string' ? ['tool', text, path] : ['tool', text];
};

// What one JSON line means for the feed. `note` is kept only as the reason if the turn fails.
// Nobody here has a terminal open, so "run /login" helps no one.
const plain = (text: string) => /not logged in|please run \/login/i.test(text) ? 'It is not logged in. On the computer that runs it, open Agents and models and log in, then try again.' : text;
type Step = { sid?: string; out: Parameters<Out>[]; note?: string };
const claudeStep = (j: any): Step => ({ sid: sessionOf(j), out: parseLine(j).flatMap((e): Step['out'] =>
  e.k === 'assistant.message' && e.text.trim() && j.message?.model !== '<synthetic>' ? [['agent', e.text.trim()]] // synthetic: claude's own error text, which the result line repeats
  : e.k === 'tool.start' ? [toolStep(e.name, e.input)]
  : e.k === 'turn.end' && e.isError ? [['error', e.text || 'turn failed']] : []) });

// Codex reports commands as `/bin/zsh -lc '<command>'`.
const unwrapShell = (c: string) => { const w = shParse(c); return w.length === 3 && /^-(l?c|Command)$/i.test(String(w[1])) && typeof w[2] === 'string' ? w[2] : c; };
// `codex exec --json` (see test/fixtures/codex-0.177.4.jsonl). `seen` holds item ids already shown: a step arrives as started and completed.
export function codexStep(j: any, seen: Set<string>): Step {
  if (j?.type === 'thread.started') return { sid: typeof j.thread_id === 'string' ? j.thread_id : undefined, out: [] };
  if (j?.type === 'turn.failed') return { out: [['error', String(j.error?.message || 'turn failed')]] };
  if (j?.type === 'error') return { out: [], note: String(j.message ?? '') }; // also sent for retries that recover
  const i = j?.item, done = j?.type === 'item.completed';
  if (!i || (!done && j.type !== 'item.started')) return { out: [] };
  if (i.type === 'agent_message') return { out: done && i.text?.trim() ? [['agent', i.text.trim()]] : [] };
  if (i.type === 'error') return { out: [], note: String(i.message ?? '') };
  if (i.type === 'web_search' && !done) return { out: [] }; // the query is only known at the end
  const lines: Step['out'] = i.type === 'command_execution' ? [toolStep('Bash', { command: unwrapShell(String(i.command ?? '')) })]
    : i.type === 'file_change' ? (i.changes ?? []).map((c: any) => toolStep('Edit', { path: c.path }))
    : i.type === 'mcp_tool_call' ? [toolStep(`mcp__${i.server}__${i.tool}`, i.arguments)]
    : i.type === 'web_search' ? [toolStep('WebSearch', { pattern: i.query })] : [];
  if (!lines.length || seen.has(i.id)) return { out: [] };
  seen.add(i.id);
  return { out: lines };
}

export function runTurn(o: Omit<Launch, 'extra'> & { extra?: string[]; prompt: string; cwd: string; onOut: Out; onLive?: OnLive; onSession?: (id: string) => void }) {
  const words = shParse(o.template).filter((w): w is string => typeof w === 'string');
  if (!words.length) throw new Error('empty agent command');
  const viaStdin = !words.includes('{prompt}') && !words.includes('{promptfile}');
  // The prompt file lives in the project's .overprint/ so sandboxed CLIs (claude reads only inside cwd) can open it.
  const rel = `.overprint/prompt-${randomBytes(4).toString('hex')}.md`, abs = join(o.cwd, rel);
  const needFile = words.includes('{promptfile}') || (WIN && words.includes('{prompt}'));
  if (needFile) { mkdirSync(join(o.cwd, '.overprint'), { recursive: true }); writeFileSync(abs, o.prompt); }
  // A file, not inline JSON: quotes do not survive every Windows .cmd shim.
  const mcpDir = o.mcpConfig ? mkdtempSync(join(tmpdir(), 'overprint-mcp-')) : undefined, mcpFile = mcpDir && join(mcpDir, 'mcp.json');
  if (mcpFile) writeFileSync(mcpFile, o.mcpConfig!, { mode: 0o600 });
  const base = words.slice(1).map(w => w === '{promptfile}' ? abs
    : w === '{prompt}' ? (WIN ? `Read your instructions from the file ${rel} in the current folder, then follow them.` : o.prompt) : w);
  const claude = base.includes('stream-json'), codex = base.includes('exec') && base.includes('--json');
  // Flags go before a trailing "-" (codex's read-stdin marker), else at the end. `codex exec resume` has no --sandbox
  // of its own, so every flag stays in front of `resume`, where codex applies it to the resumed turn too.
  const argv = (resume?: string) => {
    const flags = [...(o.extra ?? []).map(x => (mcpFile ? x.replace('{mcpfile}', () => mcpFile) : x)), ...(resume ? (claude ? ['--resume', resume] : ['resume', resume]) : [])];
    return [words[0], ...base.toSpliced(base.at(-1) === '-' ? base.length - 1 : base.length, 0, ...flags)];
  };
  const say: Out = (kind, text, path) => o.onOut(kind, kind === 'error' ? plain(text) : text, path);
  const env = { ...process.env, ...o.env, NO_COLOR: '1', FORCE_COLOR: '0' };
  let child: Child | undefined, stopped = false;
  const stop = async () => { stopped = true; await child?.kill(); };

  async function attempt(resume?: string): Promise<void> {
    let buf = '', errTail = '', note = '', flushT: NodeJS.Timeout | undefined, failed = false, started = false, gone = false;
    const held: string[] = [], seen = new Set<string>();
    const flush = () => { clearTimeout(flushT); flushT = undefined; const t = buf.replace(ANSI, '').trim(); buf = ''; if (t) say('agent', t); };
    const live = claude && o.onLive ? claudeLive(o.onLive) : undefined;
    const json = jsonLines(j => {
      live?.(j);
      const s = claude ? claudeStep(j) : codexStep(j, seen);
      if (s.sid) { started = true; o.onSession?.(s.sid); }
      if (s.note) note = s.note;
      for (const [kind, text, path] of s.out) {
        if (kind === 'error') failed = true;
        if (kind === 'error' && resume && !started) held.push(text); else say(kind, text, path);
      }
    });
    child = spawnChild(argv(resume), { cwd: o.cwd, env }, {
      out: c => { if (claude || codex) json.push(c); else { buf += c; flushT ??= setTimeout(flush, 800); } },
      err: c => { errTail = (errTail + c).slice(-1500); },
      error: e => { failed = true; say('error', `could not start "${words[0]}": ${e.message}. Is it installed and logged in?`); },
      close: code => {
        json.end(); flush();
        // The CLI quit before it opened the old session: it is gone (deleted, or from another computer). Start a new one.
        if ((gone = !!resume && !!code && !started && !stopped)) return;
        for (const t of held) say('error', t);
        const why = note || errTail.replace(ANSI, '').trim();
        if (code && !failed && !stopped) say('error', `${words[0]} exited with code ${code}${why ? `: ${why}` : ''}`);
      },
    });
    child.end(viaStdin ? o.prompt : undefined);
    await child.exited;
    if (gone && !stopped) return attempt();
  }
  // Kills the whole process tree: the CLI may have spawned tools of its own.
  const t = setTimeout(() => { say('error', `stopped after ${TURN_MS / 60_000} minutes`); stop(); }, TURN_MS); t.unref();
  const done = attempt((claude || codex) && okSession(o.resume) ? o.resume : undefined).finally(() => {
    clearTimeout(t);
    if (needFile) rmSync(abs, { force: true });
    if (mcpDir) rmSync(mcpDir, { recursive: true, force: true });
  });
  return { done, stop };
}
