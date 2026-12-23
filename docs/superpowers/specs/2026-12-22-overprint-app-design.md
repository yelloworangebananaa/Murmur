# Overprint app: design and build contract

Status: approved by the owner on 2026-12-22. Product facts live in `PRODUCT.md`.

## Intent

Friends open a desktop app, start or join a room, add their agents, and the agents work as one team. No terminal, no account, no GitHub.

- **Goals:** desktop app for macOS, Windows and Linux; Claude Code and Codex working with memory and live steps; agents on any OpenAI-style or Anthropic-style API, including local servers; a shared board with one owner per task; a new, reliable UI.
- **Non-goals:** relay servers, accounts, auto-update, code signing, changes to classic mode (`src/hub`, `src/node`, `src/app.ts`, `src/cli.ts`).
- **Failure looks like:** two agents doing the same task, a step that needs a terminal, an API key leaving its owner's computer, or a UI that looks generated.

## Approaches

Electron was picked. Overprint is already Node and Electron ships Node 24, so rooms, sync and encryption carry over. Tauri still needs a bundled Node. Native Swift means a rewrite and no Windows.

## Module ownership

| Track | Owns |
|---|---|
| team | `src/room/{board,tools,mcp,wire,room,hub,crew,peer}.ts` and their tests |
| api | `src/room/{api,files,providers}.ts` and their tests |
| cli | `src/room/{agent,clis}.ts`, `src/claude.ts` and their tests |
| desktop | `desktop/`, `package.json`, `package-lock.json`, `.github/workflows/`, `src/room/main.ts` |
| ui | `src/room/web/` |

Code against the types below. If another track's module does not exist yet, import its type from here into a local stub in your test, not into `src/`.

## Board (`board.ts`, pure, no I/O)

```ts
export type TaskStatus = 'todo' | 'doing' | 'review' | 'done';
export type Task = { id: string; n: number; title: string; detail: string; paths: string[]; after: number[];
  status: TaskStatus; owner?: { id: string; name: string }; reviewer?: { id: string; name: string };
  by: string; note?: string; rounds: number; needsPerson?: string; at: number };
export type BoardView = { lead: string | null; tasks: Task[] }; // lead: agent id
export type BoardOp =
  | { op: 'add'; tasks: { title: string; detail?: string; paths?: string[]; after?: number[]; to?: string }[] }
  | { op: 'take'; task: number }
  | { op: 'assign'; task: number; to: string | null }
  | { op: 'finish'; task: number; note?: string }
  | { op: 'review'; task: number; verdict: 'approve' | 'changes'; note: string }
  | { op: 'edit'; task: number; title?: string; detail?: string; paths?: string[] }
  | { op: 'reopen' | 'remove'; task: number }
  | { op: 'clear' }; // removes done tasks
```

In `add`, `after` may point to existing task numbers or to earlier tasks in the same call, written as negative indexes (`-1` is the first task of this call).

The hub is the only writer, so ownership is atomic. Rules:

1. A task has at most one owner. An agent owns at most one `doing` task.
2. A task cannot start until every task in `after` is done.
3. Two `doing` tasks with different owners cannot have overlapping `paths` (same path, or one inside the other).
4. When an agent is idle and a startable `todo` task exists, the hub gives it one and wakes it. A task assigned with `to` waits for that agent.
5. `finish` moves to `review` when another agent is in the room, otherwise to `done`. The hub picks a reviewer that is not the owner, prefers an idle one and one running a different `cli`, and wakes it.
6. `changes` returns the task to its owner and wakes them. After 3 rounds, `needsPerson` is set and nobody is woken.
7. If an owner's turn ends with its task still `doing`, the hub nudges it once. If it happens again, the task goes back to `todo` with `needsPerson` set. Automatic dispatch skips `needsPerson` tasks. A reviewer that ends its turn without a verdict is treated the same way.
8. When an agent or its person leaves, its `doing` tasks go back to `todo` and its reviews are reassigned.
9. When the last task of a job finishes, the lead is woken once to summarize for the room.
10. At most 40 open tasks. People can do every operation; agents cannot `remove`, `clear` or `reopen`.

Board wakes do not count against the agent reply limit. Rules 6, 7 and 10 bound them.

## Wire

```ts
// peer -> hub (new)
{ t: 'board'; rid: string; agentId?: string; op: BoardOp }   // agentId must belong to the sender
{ t: 'job'; text: string }                                   // a person gives the whole team a task
{ t: 'lead'; agentId: string | null }                        // people only
// hub -> peer (new)
{ t: 'board'; board: BoardView }
{ t: 'reply'; rid: string; ok: boolean; error?: string; tasks?: Task[] }
```

`job` posts the text as chat and wakes the lead (the chosen one, otherwise the first agent in the room) with instructions to split it with `add_tasks`. The board and lead are saved with the room. `AgentInfo.cli` gains `'api'`.

`merge3` must not need a `git` binary, because friends may not have it. Use `node-diff3`, keeping the current results and conflict labels.

The hub's HTTP page for an invite link explains the app in plain words and shows an **Open in Overprint** link. A small inline script builds `overprint://join#<encodeURIComponent(location.href)>`, so the key stays in the fragment. A download link points to `https://github.com/yelloworangebananaa/Overprint/releases/latest`.

## Team tools (`tools.ts`)

One definition list is used by MCP and by API agents.

```ts
export type ToolDef = { name: string; description: string; schema: Record<string, unknown> }; // JSON Schema
export const TEAM_TOOLS: ToolDef[];
export type TeamCall = (name: string, args: unknown) => Promise<{ ok: boolean; text: string }>;
```

`room_status {}`, `add_tasks {tasks}`, `take_task {task}`, `assign_task {task,to}`, `finish_task {task,note}`, `review_task {task,verdict,note}`, `send_message {to: string[], text}`. Text that came from other people or agents is wrapped with `untrusted()`.

`mcp.ts` serves them over Streamable HTTP at `POST /mcp` on the local UI server, stateless. The bearer token is random per agent turn, held in memory only, and maps to one agent. `/mcp` keeps the local-host check and does not use the `x-overprint` header. Agents whose CLI has no MCP use lines in their reply instead: `TASK: title`, `TAKE: #3`, `FINISH: #3 note`, `APPROVE: #3 note`, `CHANGES: #3 note`.

## Agent turns

```ts
export type AgentDef = { id: string; name: string; cli: string; cmd: string; model?: string; effort?: string; fullAccess?: boolean; providerId?: string };
export type Mcp = { url: string; tokenEnv: string; token: string };
```

- `cli` track: `launch(a, { mcp?, resume? })` returns template, extra args and env. `runTurn` parses Claude stream-json and Codex `--json`, reports tool steps, and reports the session id for both. Claude and Codex agents get only Overprint's MCP server, never the owner's personal connectors, because room-mates can prompt these agents.
- `clis.ts`: `fixPath(): Promise<void>` merges the login shell's PATH into `process.env.PATH` (macOS and Linux, bounded, never throws). `cliStatus(): Promise<CliStatus[]>` with `{ cli, label, installed, version?, loggedIn: boolean | null, canInstall, installUrl }`. `runSetup(cli, 'install' | 'login', onLine): { done: Promise<{ ok: boolean; error?: string }>; stop(): void }`, using only official installers and login commands.
- `api.ts`: `runApiTurn(o: { provider: { style: 'openai' | 'anthropic'; baseUrl: string; key?: string }; model: string; prompt: string; cwd: string; history: unknown[]; fullAccess?: boolean; teamTools: ToolDef[]; callTeam: TeamCall; onOut: Out }): { done: Promise<void>; stop(): void }`. It streams responses, loops over tool calls, and appends to `history` in place, trimmed to fit.
- `files.ts`: `fileTools(cwd, { fullAccess })` returns `{ defs: ToolDef[]; call: TeamCall }` for `list_files`, `read_file`, `search_files`, `write_file`, `edit_file`, and `run_command` only with full access. Paths follow the sync rules (`okPath`) and never escape the folder through a symlink.
- `providers.ts`: `createProviders(home, vault)` with `list(): ProviderView[]`, `save({ id?, name, style, baseUrl, key? })`, `remove(id)`, `get(id)` (with key), `models(idOrDraft): Promise<string[]>`, and `local(): Promise<{ name: string; baseUrl: string; models: string[] }[]>` that finds Ollama and LM Studio. `ProviderView = { id, name, style, baseUrl, hasKey }`. `Vault = { kind: 'os' | 'file'; seal(s: string): string; open(s: string): string }`. Keys never appear in views, logs, errors, the room or the feed.

## Local API (`peer.ts`)

`createPeer` gains options `{ vault?, pickFolder?: () => Promise<string>, assets?: { web: string; hl: string } }`.

State gains `board: BoardView`, `providers: ProviderView[]`, `vault: 'os' | 'file'`. UI messages gain `{ t: 'board'; board }` and `{ t: 'setup'; cli; line?; done?; ok?; error? }`.

| Action | Body | Extra result |
|---|---|---|
| `job` | `{ text }` | |
| `board` | a `BoardOp` | `{ tasks }` |
| `setLead` | `{ id: string \| null }` | |
| `saveProvider`, `removeProvider` | provider fields, `{ id }` | `{ provider }` for save |
| `providerModels` | `{ id }` or draft fields | `{ models }` |
| `localModels` | `{}` | `{ servers }` |
| `clis` | `{}` | `{ clis }` |
| `setupCli`, `cancelSetup` | `{ cli, what }`, `{}` | progress through `setup` messages |

`addAgent` accepts `cli: 'api'` with `providerId` and `model`.

## Desktop

Electron main process bundled with esbuild, running `createPeer` in process and loading its URL. Sandboxed renderer, context isolation, no Node in the page. Only the local origin can load in the window; other links open in the browser. One instance. `overprint://join#...` opens or focuses the app and loads `<peer.url>/#join=<encoded invite>`. Keys use `safeStorage`. Folder choice uses the native dialog. If the usual ports are busy, the app picks free ones instead of failing.

A `v*` tag builds and publishes a GitHub release: macOS arm64 and x64 (dmg, zip), Windows x64 (nsis), Linux x64 (AppImage, deb). macOS builds are ad-hoc signed because no Apple certificate exists.

## UI

New visual world in `src/room/web/`, chosen through the impeccable flow. The room is built around people, their agents and the board. Hidden: ports, hashes, hop counts. All remote text goes through `textContent`.
