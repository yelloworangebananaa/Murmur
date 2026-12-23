// Overprint peer: runs on every computer. Serves the local UI (127.0.0.1 only), keeps a local folder in live
// sync with the room (file by file, so nobody re-downloads the whole project), and runs this computer's agents.
import { createServer, type IncomingMessage } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve, extname } from 'node:path';
import { homedir, networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { WebSocket, WebSocketServer } from 'ws';
import { newId, sanitize, isId } from '../shared.ts';
import { createRoomHub, ROOM_HUB_PORT, MAX_HOPS, type Ev } from './hub.ts';
import { PRESETS, runTurn, modelOptions, okModel, okEffort } from './agent.ts';
import { exec } from '../claude.ts';
import { connect as wireConnect, agentName, okHops, MAX_FRAME, type Channel, type HubMsg, type PeerMsg, type Reply, type UiMsg } from './wire.ts';
import { folderSync, fsDisk, okPath } from './sync.ts';
import { createCrew, type AgentDef, type Turn } from './crew.ts';
import { boardOp, type BoardOp, type BoardView } from './board.ts';
import { TEAM_TOOLS, teamCall } from './tools.ts';
import { createMcp, MCP_TOKEN_ENV } from './mcp.ts';
import { fileVault, type ProviderView, type Vault } from './providers.ts';
export type { Vault };

export const ROOM_UI_PORT = 7441;
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
// Worked out only when nobody passes `assets`: a bundled desktop app has no import.meta.url to resolve these from.
const ownAssets = () => ({ web: fileURLToPath(new URL('./web/', import.meta.url)), hl: fileURLToPath(import.meta.resolve('@highlightjs/cdn-assets/es/highlight.min.js')) }); // hl: syntax colors in the code view
// Parts of the app that load on first use; tests pass fakes.
const PARTS = { providers: () => import('./providers.ts'), api: () => import('./api.ts'), clis: () => import('./clis.ts'), needs: () => import('./needs.ts') };
type Parts = { [K in keyof typeof PARTS]: () => Promise<any> };
const REPLY_MS = 15_000;

// Servers like to repeat the key in their error text. It must not reach the room, the page or a log.
const hide = (text: unknown, key?: string) => key ? String(text).split(key).join('[key]') : String(text);

// Prefer a Tailscale address (100.64.0.0/10) so invites work across the internet; else the LAN address.
const tailscale = (a: string) => { const [x, y] = a.split('.').map(Number); return x === 100 && y >= 64 && y < 128; };
const lanIp = () => {
  const v4 = Object.values(networkInterfaces()).flat().filter(i => i?.family === 'IPv4' && !i.internal).map(i => i!.address);
  return v4.find(tailscale) ?? v4[0] ?? '127.0.0.1';
};

// Native "choose folder" dialog per OS. Prints the chosen path; non-zero exit when cancelled.
export function folderDialog(os = process.platform): string[][] {
  if (os === 'darwin') return [['osascript', '-e', 'POSIX path of (choose folder with prompt "Choose a folder for Overprint")']];
  if (os === 'win32') return [['powershell', '-NoProfile', '-STA', '-Command', "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; if ($d.ShowDialog() -eq 'OK') { $d.SelectedPath } else { exit 1 }"]];
  return [['zenity', '--file-selection', '--directory'], ['kdialog', '--getexistingdirectory']];
}
function hopsOf(v: unknown) {
  const n = okHops(v);
  if (n === undefined) throw new Error('agent reply limit must be a whole number from 0 to 1000, or unlimited');
  return n;
}
async function askFolder() {
  for (const argv of folderDialog()) {
    const r = await exec(argv, 600_000);
    if (r.ok) return r.out.replace(/(.)[\\/]$/, '$1');
    if (!/ENOENT/.test(r.out)) return ''; // cancelled
  }
  throw new Error('no folder dialog on this computer; type the path');
}

// How to try the project on this computer: guessed from the files in the folder.
export function runSteps(dir: string, os = process.platform): string[] {
  const has = (f: string) => existsSync(join(dir, f));
  if (has('package.json')) {
    let s: Record<string, string> = {};
    try { s = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).scripts ?? {}; } catch {}
    return ['npm install', ...(s.dev ? ['npm run dev'] : s.start ? ['npm start'] : [])];
  }
  if (has('Cargo.toml')) return ['cargo run'];
  if (has('go.mod')) return ['go run .'];
  const py = os === 'win32' ? 'python' : 'python3', main = ['main.py', 'app.py'].find(has);
  if (has('requirements.txt') || main) return [...(has('requirements.txt') ? [`${py} -m pip install -r requirements.txt`] : []), ...(main ? [`${py} ${main}`] : [])];
  if (has('index.html')) return [`${os === 'darwin' ? 'open' : os === 'win32' ? 'start' : 'xdg-open'} index.html`];
  return [];
}

type Conf = { peerId: string; name?: string; room?: { name?: string; hubUrl: string; roomId: string; key: string; folder: string; hosted?: boolean; invite: string };
  agents: AgentDef[] };

export async function createPeer(o: { home: string; port?: number; hubPort?: number; hubHost?: string; publicHost?: string;
  vault?: Vault; pickFolder?: () => Promise<string>; assets?: { web: string; hl: string }; parts?: Partial<Parts> }) {
  mkdirSync(o.home, { recursive: true });
  const confFile = join(o.home, 'room.json');
  const conf: Conf = existsSync(confFile) ? JSON.parse(readFileSync(confFile, 'utf8')) : { peerId: newId(), agents: [] };
  const saveConf = () => writeFileSync(confFile, JSON.stringify(conf, null, 2), { mode: 0o600 });
  saveConf();
  const parts: Parts = { ...PARTS, ...o.parts }, assets = o.assets ?? ownAssets(), vault = o.vault ?? fileVault(o.home);
  const providers: { list(): ProviderView[]; save(p: unknown): ProviderView; remove(id: string): void; get(id: string): any; models(x: unknown): Promise<string[]>; local(): Promise<unknown[]> } =
    (await parts.providers()).createProviders(o.home, vault);

  let hub: Awaited<ReturnType<typeof createRoomHub>> | null = null;
  let ws: WebSocket | null = null, inRoom = false, connected = false, roomName = '', myColor = '', denied = '', closing = false, retry: NodeJS.Timeout | undefined;
  let presence: { peers: any[]; agents: any[]; maxHops?: number | null } = { peers: [], agents: [] };
  let feed: Ev[] = [];
  const noBoard = (): BoardView => ({ lead: null, tasks: [] });
  let board = noBoard(), ready = false; // ready: the room knows this computer's agents
  let setup: { stop(): void } | null = null;
  const ui = new Set<WebSocket>();
  const toUi = (m: UiMsg) => { const s = JSON.stringify(m); for (const c of ui) if (c.readyState === 1) c.send(s); };
  let ch: Channel<HubMsg> | null = null;
  const toHub = (m: PeerMsg) => { if (connected) ch?.send(m); };

  let root = '', disk: ReturnType<typeof fsDisk> | null = null, sync: ReturnType<typeof folderSync> | null = null;

  // Board operations wait for the hub's answer.
  const waiting = new Map<string, (r: Reply) => void>();
  const drop = () => { for (const f of [...waiting.values()]) f({ t: 'reply', rid: '', ok: false, error: 'the connection to the room was lost' }); };
  function ask(op: BoardOp, agentId?: string) {
    if (!connected) return Promise.resolve({ ok: false, error: 'not connected to the room' } as Reply);
    return new Promise<Reply>(res => {
      const rid = newId(), end = (r: Reply) => { clearTimeout(t); waiting.delete(rid); res(r); };
      const t = setTimeout(end, REPLY_MS, { t: 'reply', rid, ok: false, error: 'the room did not answer' });
      waiting.set(rid, end);
      toHub({ t: 'board', rid, ...(agentId ? { agentId } : {}), op });
    });
  }

  const apiTurn: Turn = i => {
    let run: { done: Promise<void>; stop(): void } | undefined, stopped = false;
    const p = providers.get(i.agent.providerId ?? '');
    const done = (async () => {
      if (!p) throw new Error('its API provider was removed; choose another one in its settings');
      const { runApiTurn } = await parts.api();
      if (stopped) return;
      run = runApiTurn({ provider: { style: p.style, baseUrl: p.baseUrl, key: p.key }, model: i.agent.model, prompt: i.prompt, cwd: i.cwd, history: i.history, fullAccess: i.agent.fullAccess,
        teamTools: TEAM_TOOLS, callTeam: i.team!.call, onOut: (k: 'agent' | 'tool' | 'error', t: string) => i.onOut(k, hide(t, p.key)), onLive: i.onLive });
      await run!.done;
    })().catch(e => { throw new Error(hide(e.message, p?.key)); });
    return { done, stop() { stopped = true; run?.stop(); } };
  };
  const mcp = createMcp();
  const room = () => ({ name: roomName, me: conf.name, peers: presence.peers, agents: presence.agents, feed, cwd: root, board });
  const crew = createCrew({ turn: i => i.agent.cli === 'api' ? apiTurn(i) : runTurn(i), send: toHub, room, op: (id, op) => ask(op, id), shares: p => disk?.shares(p) ?? false,
    team(a, hops) {
      const call = teamCall({ me: a, view: room, op: op => crew.act(a.id, op), say: text => toHub({ t: 'feed', agentId: a.id, kind: 'agent', text, hops }) });
      if (a.cli === 'api') return { call, close() {} };
      const { token, close } = mcp.open(call);
      return { call, close, mcp: { url: `${url()}/mcp`, tokenEnv: MCP_TOKEN_ENV, token } };
    } });
  // A note for the person at this computer only. The room's history does not have it, so it is added to that again.
  const notes: Ev[] = [];
  function tell(text: string) {
    const ev: Ev = { id: newId(), at: Date.now(), kind: 'note', from: 'overprint', fromKind: 'system', text };
    notes.push(ev); feed.push(ev); toUi({ t: 'feed', ev });
  }
  const unread = (e: Error) => tell(`Overprint cannot read the project folder, so nothing is shared right now (${e.message}). Check that the folder is still there, then open the room again.`);
  function openFolder(folder: string, id: string) {
    disk?.close();
    const d = disk = fsDisk(folder, id, tell);
    root = d.root;
    const s = sync = folderSync(d, { send: toHub, emit: toUi, who: () => ({ agent: crew.busy(), name: conf.name, color: myColor }) });
    d.watch(paths => { s.local(paths).catch(unread); });
  }

  // ---------------- hub connection ----------------
  function connect() {
    const R = conf.room;
    if (!R || closing) return;
    clearTimeout(retry);
    const sock = ws = new WebSocket(R.hubUrl.replace(/^http/, 'ws') + '/ws', { maxPayload: MAX_FRAME });
    sock.on('close', () => {
      if (ws !== sock) return;
      connected = ready = false; ch = null; drop(); sync?.offline(); sendState();
      if (!closing && !denied && inRoom) retry = setTimeout(connect, 2000);
    });
    sock.on('error', () => {});
    wireConnect(sock, R.roomId, R.key, { peerId: conf.peerId, name: conf.name ?? '', folder: root, os: process.platform }).then(c => {
      if (ws !== sock || !c) return; // left the room meanwhile, or the connection failed (close retries)
      if ('denied' in c) { denied = c.denied; sendState(); return sock.close(); }
      const s = sync!;
      ch = c.ch; roomName = c.welcome.room.name; myColor = c.welcome.color; denied = '';
      if (conf.room && conf.room.name !== roomName) { conf.room.name = roomName; saveConf(); }
      s.welcome();
      c.ch.on(m => {
        if (ws !== sock) return; // late frames from a room we already left
        if (m.t === 'file') s.remote(m);
        else if (m.t === 'synced') {
          connected = true;
          s.synced().then(() => { if (ws !== sock) return; crew.publish(); ready = true; crew.board(board, true); sendState(); }).catch(unread);
        }
        else if (m.t === 'board') { board = m.board; toUi(m); if (ready) crew.board(board); }
        else if (m.t === 'reply') waiting.get(m.rid)?.(m);
        else if (m.t === 'history') { feed = [...m.feed, ...notes]; sendState(); }
        else if (m.t === 'feed') { feed.push(m.ev); if (feed.length > 300) feed.shift(); toUi(m); }
        else if (m.t === 'live') toUi(m);
        else if (m.t === 'presence') { const first = !presence.peers.length; presence = { peers: m.peers, agents: m.agents, maxHops: m.maxHops }; toUi({ t: 'presence', ...presence }); if (first) sendState(); }
        else if (m.t === 'wake') crew.wake(m.agentId, { from: m.from, text: m.text, hops: m.hops, seq: m.seq, as: m.as });
      });
    });
  }
  const state = () => ({ t: 'state', me: { id: conf.peerId, name: conf.name ?? '', color: myColor }, presets: PRESETS, cwd: process.cwd(), os: process.platform,
    last: !inRoom && conf.room ? { name: conf.room.name ?? '', folder: conf.room.folder, hosted: !!conf.room.hosted } : null,
    run: inRoom ? runSteps(root) : [],
    room: inRoom && conf.room ? { id: conf.room.roomId, name: roomName, invite: conf.room.hosted && hub ? inviteFor(hub.port, conf.room.roomId, conf.room.key) : conf.room.invite, // the address changes when Tailscale connects
       folder: conf.room.folder, hosted: !!conf.room.hosted, connected: connected && presence.peers.length > 0, denied, maxHops: presence.maxHops } : null,
    peers: presence.peers, agents: presence.agents, mine: crew.list().map(a => ({ ...a, providerId: crew.get(a.id)?.providerId })), access: Object.fromEntries(conf.agents.map(a => [a.id, !!a.fullAccess])), files: sync?.paths() ?? [], feed, board,
    providers: providers.list().map(({ id, name, style, baseUrl, hasKey }) => ({ id, name, style, baseUrl, hasKey })), vault: vault.kind });
  const sendState = () => toUi(state());

  async function enter(room: NonNullable<Conf['room']>, name: string) {
    leave();
    conf.name = sanitize(name, 32) || 'guest'; conf.room = room; saveConf();
    openFolder(room.folder, room.roomId);
    inRoom = true;
    crew.load(conf.agents);
    connect();
  }
  function leave() {
    clearTimeout(retry);
    crew.clear();
    const s = ws; ws = null; s?.close();
    sync?.offline(); // a change still on its way must not reach the next room
    disk?.close();
    drop();
    inRoom = false; connected = ready = false; board = noBoard(); feed = []; notes.length = 0; presence = { peers: [], agents: [] }; roomName = ''; denied = ''; ch = null;
  }
  async function ensureHub() {
    const open = (port: number) => createRoomHub({ dataDir: join(o.home, 'hub'), port, host: o.hubHost ?? '0.0.0.0' });
    // The usual port can be taken by another program; the invite link carries whichever port we get.
    hub ??= await open(o.hubPort ?? ROOM_HUB_PORT).catch(e => { if (e.code !== 'EADDRINUSE' || o.hubPort !== undefined) throw e; return open(0); });
    return hub;
  }
  const pickModel = (b: any) => {
    if (b.model && !okModel(b.model)) throw new Error('model names use letters, numbers and . _ - : / [ ]');
    if (b.effort && !okEffort(b.effort)) throw new Error('unknown effort level');
    return { ...(b.model ? { model: b.model } : {}), ...(b.effort ? { effort: b.effort } : {}) };
  };
  // An API model is a field in a request, not a command-line word, so any name the server uses is fine.
  const pickApi = (b: any) => {
    const model = sanitize(b.model, 120).trim();
    if (!providers.list().some(p => p.id === b.providerId)) throw new Error('choose an API provider first');
    if (!model) throw new Error('choose a model');
    return { providerId: b.providerId as string, model };
  };
  const online = () => { if (!connected) throw new Error('not connected to the room'); };
  // Provider actions: an error must never carry the key.
  const keySafe = async <T>(key: unknown, fn: () => Promise<T> | T) => { try { return await fn(); } catch (e: any) { throw new Error(hide(e.message, typeof key === 'string' ? key : undefined)); } };
  // The key rides in the #fragment, which browsers never send to a server, so opening the link cannot leak it.
  const inviteFor = (port: number, id: string, key: string) => `http://${o.publicHost ?? process.env.OVERPRINT_PUBLIC_HOST ?? lanIp()}:${port}/r/${id}#key=${key}`;
  const defaultFolder = (name: string) => join(homedir(), 'Overprint', name.replace(/[^A-Za-z0-9 _-]/g, '').trim() || 'room');

  // ---------------- local API (this computer only) ----------------
  const api: Record<string, (b: any) => Promise<unknown> | unknown> = {
    async create(b) {
      const name = sanitize(b.name, 32), roomN = sanitize(b.room, 60) || 'my project';
      if (!name) throw new Error('pick a name');
      const folder = String(b.folder ?? '').trim();
      if (!folder) throw new Error('choose a project folder');
      const maxHops = b.maxHops === undefined ? MAX_HOPS : hopsOf(b.maxHops);
      const h = await ensureHub(), { id, key } = h.createRoom(roomN, maxHops);
      await enter({ hubUrl: `http://127.0.0.1:${h.port}`, roomId: id, key, folder: resolve(folder), hosted: true, invite: inviteFor(h.port, id, key) }, name);
    },
    async join(b) {
      let u: URL;
      try { u = new URL(String(b.link).trim()); } catch { throw new Error('that is not an invite link'); }
      const roomId = /^\/r\/([^/]+)$/.exec(u.pathname)?.[1], key = new URLSearchParams(u.hash.slice(1)).get('key') ?? u.searchParams.get('key'); // ?key= from older links
      if (!/^https?:$/.test(u.protocol) || !isId(roomId) || !key || key.length > 200) throw new Error('that is not an invite link');
      if (!sanitize(b.name, 32)) throw new Error('pick a name');
      await enter({ hubUrl: u.origin, roomId, key, folder: resolve(String(b.folder || defaultFolder(roomId))), invite: u.href }, b.name);
    },
    leave() { leave(); conf.room = undefined; conf.agents = []; saveConf(); },
    async rejoin() {
      if (!conf.room) throw new Error('no room to rejoin');
      if (conf.room.hosted) { // re-host; the port or LAN address may have changed
        const port = (await ensureHub()).port;
        Object.assign(conf.room, { hubUrl: `http://127.0.0.1:${port}`, invite: inviteFor(port, conf.room.roomId, conf.room.key) });
      }
      await enter(conf.room, conf.name ?? 'guest');
    },
    say(b) { toHub({ t: 'say', text: sanitize(b.text, 8000) }); },
    job(b) {
      const text = sanitize(b.text, 8000).trim();
      if (!text) throw new Error('write what the team should do');
      online(); toHub({ t: 'job', text });
    },
    async board(b) {
      const r = await ask(boardOp(b));
      if (!r.ok) throw new Error(r.error);
      return { tasks: r.tasks ?? [] };
    },
    setLead(b) {
      if (b.id !== null && !presence.agents.some(a => a.id === b.id)) throw new Error('no such agent');
      online(); toHub({ t: 'lead', agentId: b.id });
    },
    addAgent(b) {
      const isApi = b.cli === 'api', taken = () => presence.agents.some(a => a.name.toLowerCase() === name.toLowerCase());
      let name = agentName(b.name);
      const cmd = isApi ? '' : b.cli === 'custom' ? sanitize(b.cmd, 500) : Object.hasOwn(PRESETS, b.cli) ? PRESETS[b.cli] : '';
      if (!name || (!cmd && !isApi)) throw new Error('agent needs a name (letters, numbers, - or _) and a CLI');
      if (b.numbered) for (let base = name, i = 2; taken(); i++) name = base + i; // nobody typed this name, so take the next free one
      if (taken()) throw new Error(`there is already an agent called ${name}`);
      const d = { id: newId(), name, cli: b.cli as string, cmd, ...(isApi ? pickApi(b) : pickModel(b)), fullAccess: b.fullAccess === true };
      conf.agents.push(d); saveConf(); crew.load(conf.agents); crew.publish();
    },
    // Change model/effort, or full access, of one of my agents; takes effect on its next turn.
    async setAgent(b) {
      const d = conf.agents.find(x => x.id === b.id), a = crew.get(b.id);
      if (!d || !a) throw new Error('no such agent');
      if ('fullAccess' in b) {
        if (typeof b.fullAccess !== 'boolean') throw new Error('fullAccess must be true or false');
        d.fullAccess = a.fullAccess = b.fullAccess;
      } else if (d.cli === 'api') {
        const n = pickApi({ providerId: d.providerId, ...b });
        if (n.providerId !== d.providerId) a.history.length = 0; // another API may not understand the old conversation
        Object.assign(d, n); Object.assign(a, n);
      } else {
        Object.assign(d, { model: undefined, effort: undefined }, pickModel(b));
        a.model = d.model; a.effort = d.effort;
      }
      saveConf(); crew.publish();
    },
    removeAgent(b) { crew.remove(b.id); conf.agents = conf.agents.filter(a => a.id !== b.id); saveConf(); crew.publish(); },
    stopAgent(b) { crew.stop(b.id); },
    // Shows the project in Finder, Explorer or the file manager. Only ever this room's folder.
    openFolder() {
      if (!inRoom) throw new Error('open a room first');
      execFile(process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open', [root], () => {});
    },
    async pickFolder() { return { folder: await (o.pickFolder ?? askFolder)() }; },
    saveProvider: b => keySafe(b.key, async () => { const { id, name, style, baseUrl, hasKey } = await providers.save({ id: b.id, name: b.name, style: b.style, baseUrl: b.baseUrl, key: b.key }); return { provider: { id, name, style, baseUrl, hasKey } }; }),
    removeProvider: b => keySafe(undefined, async () => { await providers.remove(String(b.id)); }),
    providerModels: b => keySafe(b.key || (b.id && providers.get(String(b.id))?.key), async () => ({ models: await providers.models(b.baseUrl ? b : String(b.id)) })),
    async localModels() { return { servers: await providers.local() }; },
    async clis() { return { clis: await (await parts.clis()).cliStatus() }; },
    async needs() { return { needs: await (await parts.needs()).needs() }; },
    // Installs or logs in one CLI, or one of the wizard's other needs. Progress goes to the page as `setup` messages.
    async setupCli(b) {
      const cli = String(b.cli);
      if (b.what !== 'install' && b.what !== 'login') throw new Error('unknown setup step');
      if (setup) throw new Error('another setup is still running');
      setup = { stop() {} }; // taken before the first await, so two clicks cannot start two
      let run: { done: Promise<{ ok: boolean; error?: string }>; stop(): void }, m: any;
      try { m = await parts.clis();
        const say = (line: string) => toUi({ t: 'setup', cli, line: sanitize(line, 2000) });
        run = ['ollama', 'model', 'tailscale'].includes(cli) ? (await parts.needs()).runNeed(cli, say) : m.runSetup(cli, b.what, say); } catch (e) { setup = null; throw e; }
      setup = run;
      const end = (r: { ok: boolean; error?: string }) => { setup = null; toUi({ t: 'setup', cli, done: true, ok: r.ok, ...(r.error ? { error: r.error } : {}) }); if (r.ok && cli === 'tailscale') sendState(); }; // a new invite address
      run.done.then(async r => { if (r.ok) await m.fixPath?.(); end(r); }).catch(e => end({ ok: false, error: e.message })); // a new CLI may sit in a folder that was not on PATH before
    },
    cancelSetup() { setup?.stop(); },
    // Agent reply limit for the room: the hub lives in the host's process, so only the host can change it.
    async setMaxHops(b) {
      if (!conf.room?.hosted || !hub || !inRoom) throw new Error('only the room host can change the agent reply limit');
      hub.setMaxHops(conf.room.roomId, hopsOf(b.maxHops));
    },
  };
  // Local UI only: reject other hosts (DNS rebinding) and cross-site requests (custom header forces a CORS preflight we never answer).
  const localHost = (req: IncomingMessage) => /^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '');
  const server = createServer(async (req, res) => {
    const json = (code: number, v: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    if (!localHost(req)) return json(403, { error: 'local only' });
    const url = new URL(req.url ?? '/', 'http://x');
    try {
      if (url.pathname === '/mcp') return await mcp.handle(req, res); // agents on this computer; their turn's token is the pass
      if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
        if (req.headers['x-overprint'] !== '1') return json(403, { error: 'missing header' });
        const act = url.pathname.slice(5), fn = Object.hasOwn(api, act) ? api[act] : undefined;
        if (!fn) return json(404, { error: 'no such action' });
        let body = '';
        for await (const c of req) { body += c; if (body.length > 1 << 20) return json(413, { error: 'too big' }); }
        const out = await fn(JSON.parse(body || '{}'));
        sendState();
        return json(200, { ok: true, ...(out as object | undefined) });
      }
      if (url.pathname === '/api/models') return json(200, modelOptions());
      if (url.pathname === '/api/file') {
        const p = okPath(url.searchParams.get('path') ?? '');
        const buf = p && disk ? disk.read(p) : null;
        if (!buf) return json(404, { error: 'not found' });
        return json(200, buf.includes(0) ? { binary: true, size: buf.length } : { text: buf.toString('utf8') });
      }
      const f = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      if (!/^[a-z0-9-]+\.(html|js|css|svg|woff2)$/.test(f)) return json(404, { error: 'not found' });
      const body = await readFile(f === 'hl.js' ? assets.hl : join(assets.web, f)).catch(() => null);
      if (!body) return json(404, { error: 'not found' });
      res.writeHead(200, { 'content-type': TYPES[extname(f)], 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...(f.endsWith('.html') ? { 'content-security-policy': CSP } : {}) });
      res.end(body);
    } catch (e: any) { if (res.headersSent) res.end(); else json(400, { error: e.message }); }
  });
  const url = () => `http://127.0.0.1:${(server.address() as any).port}`;
  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('error', () => {}); // see hub.ts
  wss.on('connection', (c, req) => {
    if (!localHost(req) || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(req.headers.origin ?? '')) return c.close();
    ui.add(c); c.send(JSON.stringify(state()));
    c.on('close', () => ui.delete(c));
    c.on('error', () => {});
  });
  await new Promise<void>((ok, bad) => { server.once('error', bad); server.listen(o.port ?? ROOM_UI_PORT, '127.0.0.1', () => ok()); });

  // No auto-resume: a restart opens the home screen, which offers to rejoin the last room. Auto-entering it
  // showed an old project's chat when you started Overprint for a different one.

  return {
    url: url(),
    api, state, get folder() { return root; },
    async close() {
      closing = true; setup?.stop(); leave();
      for (const c of ui) c.terminate();
      wss.close(); server.closeAllConnections(); await new Promise(r => server.close(() => r(null)));
      await hub?.close();
    },
  };
}
