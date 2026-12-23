// Everything Overprint knows about each agent CLI, one entry each: to support another one, add it here.
// Only data and small pure functions, so the rules, the installers, the launcher and the page can all read it.

export type Mcp = { url: string; tokenEnv: string; token: string };
type Access = { off: string[]; full: string[]; env?: (full: boolean) => Record<string, string> };
export type Kind = {
  label: string; // what the page calls it
  name?: string; // name of a new agent, when it is not the label
  command: string;
  // Files and folders of its settings. They are never shared: a friend could otherwise plant hooks, MCP servers or
  // permission rules that run commands on your computer the next time your agent starts.
  settings: string[];
  // Shell access. Off (default): the agent edits files but cannot run commands, so no tests or scripts on this computer.
  // Full access: the CLI runs with no permission checks, like your own terminal session.
  access: Access;
  isolate?: string[]; // keeps the owner's own MCP servers, plugins and hooks out of every turn, because room-mates can prompt it
  pick?: (model?: string, effort?: string) => string[]; // flags for a model and an effort level
  // Gives it Overprint's team tools, pre-approved. A kind without this writes TASK:/TAKE:/FINISH: lines instead.
  // The token travels in the environment; argv and the config file only name the variable.
  tools?: (m: Mcp) => { extra: string[]; mcpConfig?: string };
  url: string; // how to install it by hand
  // Official one-line installers, from each CLI's own docs (checked 2026-12-22). Listed only when they need no Node, npm,
  // sudo or terminal: Gemini's docs offer npm and Homebrew only, and OpenCode's script does not run in PowerShell.
  sh?: string; ps?: string; env?: Record<string, string>;
  login?: string[]; status?: string[]; loggedIn?: (out: string, ok: boolean) => boolean | null;
};

// How the prompt gets there, in order of preference (stdin and files dodge Windows' command-line length and quoting limits):
//   no token     -> prompt on stdin
//   {promptfile} -> path of a file holding the prompt
//   {prompt}     -> the prompt as one argument (on Windows: a short "read this file" pointer instead)
export const KINDS: Record<string, Kind> = {
  claude: {
    label: 'Claude Code', name: 'Claude', command: 'claude -p --output-format stream-json --verbose --include-partial-messages', settings: ['.claude', '.mcp.json'],
    // Bash is not the only way out: PowerShell (Windows) and Monitor run commands; the others reach the owner's own sessions, cloud agents and plugins.
    access: { off: ['--permission-mode', 'acceptEdits', '--disallowedTools=Bash,PowerShell,Monitor,SendMessage,RemoteTrigger,SavePlugin'], full: ['--permission-mode', 'bypassPermissions'] },
    isolate: ['--setting-sources=', '--strict-mcp-config'],
    pick: (m, e) => [...(m ? ['--model', m] : []), ...(e ? ['--effort', e] : [])],
    tools: m => ({ extra: ['--mcp-config={mcpfile}', '--allowedTools=mcp__overprint'],
      mcpConfig: JSON.stringify({ mcpServers: { overprint: { type: 'http', url: m.url, headers: { Authorization: `Bearer \${${m.tokenEnv}}` }, alwaysLoad: true } } }) }),
    url: 'https://code.claude.com/docs/en/setup', sh: 'curl -fsSL https://claude.ai/install.sh | bash', ps: 'irm https://claude.ai/install.ps1 | iex',
    login: ['auth', 'login'], status: ['auth', 'status'],
    loggedIn: out => { try { const v = JSON.parse(out).loggedIn; return typeof v === 'boolean' ? v : null; } catch { return null; } },
  },
  codex: {
    label: 'Codex', command: 'codex exec --json --skip-git-repo-check -', settings: ['.codex'],
    // It can't drop its shell (that is how it works), so off = its workspace sandbox: commands only inside the folder, no network.
    // Personal .rules files can let commands run outside the sandbox. The env filter hides KEY/SECRET/TOKEN names from commands.
    access: { off: ['--sandbox', 'workspace-write', '--ignore-rules', '-c', 'shell_environment_policy.ignore_default_excludes=false'], full: ['--dangerously-bypass-approvals-and-sandbox'] },
    isolate: ['--ignore-user-config', '-c', 'features.apps=false', '-c', 'features.plugins=false', '-c', 'features.hooks=false'],
    // Unquoted value: codex parses -c as TOML and falls back to the raw string, which also survives cmd.exe quoting.
    pick: (m, e) => [...(m ? ['-m', m] : []), ...(e ? ['-c', `model_reasoning_effort=${e}`] : [])],
    tools: m => ({ extra: [`url=${m.url}`, `bearer_token_env_var=${m.tokenEnv}`, 'default_tools_approval_mode=approve'].flatMap(x => ['-c', `mcp_servers.overprint.${x}`]) }),
    url: 'https://developers.openai.com/codex/cli', sh: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh', ps: 'irm https://chatgpt.com/codex/install.ps1 | iex', env: { CODEX_NON_INTERACTIVE: '1' },
    login: ['login'], status: ['login', 'status'], loggedIn: (out, ok) => (/not logged in/i.test(out) ? false : ok ? true : null),
  },
  gemini: {
    label: 'Gemini CLI', name: 'Gemini', command: 'gemini', settings: ['.gemini'], access: { off: ['--approval-mode', 'auto_edit'], full: ['--yolo'] },
    url: 'https://github.com/google-gemini/gemini-cli#-installation',
  },
  opencode: {
    label: 'OpenCode', command: 'opencode run {prompt}', settings: ['.opencode', 'opencode.json', 'opencode.jsonc'],
    access: { off: [], full: [], env: full => ({ OPENCODE_PERMISSION: JSON.stringify(full ? { edit: 'allow', bash: 'allow', webfetch: 'allow' } : { edit: 'allow', bash: 'deny' }) }) },
    url: 'https://opencode.ai/docs/', sh: 'curl -fsSL https://opencode.ai/v2/install | bash',
  },
  aider: {
    label: 'Aider', command: 'aider --yes-always --no-git --no-auto-commits --message-file {promptfile}', settings: ['.aider.conf.yml'], access: { off: ['--no-suggest-shell-commands'], full: [] },
    url: 'https://aider.chat/docs/install.html', sh: 'curl -LsSf https://aider.chat/install.sh | sh', ps: 'irm https://aider.chat/install.ps1 | iex',
  },
};
export const kindOf = (cli: string): Kind | undefined => Object.hasOwn(KINDS, cli) ? KINDS[cli] : undefined;
// Has the team tools: over MCP, or, for an API agent, called directly.
export const hasTools = (cli: string) => cli === 'api' || !!kindOf(cli)?.tools;
// What the page needs to know.
export const kindList = () => Object.entries(KINDS).map(([cli, k]) => ({ cli, label: k.label, name: k.name ?? k.label }));
