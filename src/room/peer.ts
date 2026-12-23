// Overprint peer: runs on every computer. Serves the local UI (127.0.0.1 only), keeps a local folder in live
// sync with the room (file by file, so nobody re-downloads the whole project), and runs this computer's agents.
import { createServer, type IncomingMessage } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve, extname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { WebSocket, WebSocketServer } from 'ws';
import { newId, sanitize } from '../shared.ts';
import { createRoomHub, ROOM_HUB_PORT, MAX_HOPS } from './hub.ts';
import { runTurn, modelOptions, okModel, okEffort } from './agent.ts';
import { WIN, exec } from '../claude.ts';
import { agentName, okHops, type UiMsg } from './wire.ts';
import { okPath } from './paths.ts';
import { kindList, kindOf } from './kinds.ts';
import { addresses, inviteLink, needsTailscale, onTailscale, readInvite, wifiAddress } from './invite.ts';
import type { Door } from './door.ts';
import { openSession, type RoomConf, type Session } from './session.ts';
import { createSetup, type Clis, type NeedsPart } from './setup.ts';
import type { AgentDef, Turn } from './crew.ts';
import { boardOp } from './board.ts';
import { TEAM_TOOLS } from './tools.ts';
import { createMcp, MCP_TOKEN_ENV } from './mcp.ts';
import { fileVault, LOCAL_API, type ProviderView, type Vault } from './providers.ts';
import { scrub } from './api.ts';
export type { Vault };

export const ROOM_UI_PORT = 7441;
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
// Worked out only when nobody passes `assets`: a bundled desktop app has no import.meta.url to resolve these from.
const ownAssets = () => ({ web: fileURLToPath(new URL('./web/', import.meta.url)), hl: fileURLToPath(import.meta.resolve('@highlightjs/cdn-assets/es/highlight.min.js')) }); // hl: syntax colors in the code view
// Parts of the app that load on first use; tests pass fakes.
const PARTS = { providers: () => import('./providers.ts'), api: () => import('./api.ts'), clis: (): Promise<Clis> => import('./clis.ts'), needs: (): Promise<NeedsPart> => import('./needs.ts'),
  door: async () => (await import('./door.ts')).openDoor };
type Parts = typeof PARTS;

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

const OWN_DOOR = fileURLToPath(new URL('../../build/door', import.meta.url));
type Conf = { peerId: string; name?: string; room?: RoomConf; agents: AgentDef[] };

// door: the folder of the program that makes a room's web address. addresses: of this computer, as friends would reach it. publicHost: use this one, whatever the network looks like.
export async function createPeer(o: { home: string; port?: number; hubPort?: number; hubHost?: string; publicHost?: string; addresses?: () => string[]; door?: string;
  vault?: Vault; pickFolder?: () => Promise<string>; assets?: { web: string; hl: string }; parts?: Partial<Parts> }) {
  mkdirSync(o.home, { recursive: true });
  const confFile = join(o.home, 'room.json');
  const conf: Conf = existsSync(confFile) ? JSON.parse(readFileSync(confFile, 'utf8')) : { peerId: newId(), agents: [] };
  const saveConf = () => writeFileSync(confFile, JSON.stringify(conf, null, 2), { mode: 0o600 });
  saveConf();
  const parts: Parts = { ...PARTS, ...o.parts }, assets = o.assets ?? ownAssets(), vault = o.vault ?? fileVault(o.home);
  const providers = (await parts.providers()).createProviders(o.home, vault);

  const shown = ({ id, name, style, baseUrl, hasKey }: ProviderView) => ({ id, name, style, baseUrl, hasKey }); // field by field: the key never goes to the page

  const ui = new Set<WebSocket>();
  const toUi = (m: UiMsg) => { const s = JSON.stringify(m); for (const c of ui) if (c.readyState === 1) c.send(s); };
  let hub: Awaited<ReturnType<typeof createRoomHub>> | null = null, session: Session | null = null;
  const here = () => { if (!session) throw new Error('open a room first'); return session; };

  // ---------------- friends ----------------
  const publicHost = () => o.publicHost ?? process.env.OVERPRINT_PUBLIC_HOST, nets = o.addresses ?? addresses;
  let door: Door | null = null, lastDoor = Promise.resolve(); // two at once would be the same Tailscale device twice
  // The address changes when the door opens, so a hosted room's link is made each time it is asked for.
  const inviteOf = (r: RoomConf) => r.hosted && hub ? inviteLink(publicHost() || !door ? `http://${publicHost() ?? wifiAddress(nets())}:${hub.port}` : door.url, r.roomId, r.key) : r.invite;
  const reachable = (r: RoomConf) => r.hosted ? !!(publicHost() || door) : !needsTailscale(r.hubUrl) || onTailscale(nets());
  function openDoor(onLine: (l: string) => void) {
    const at = session;
    let run: { stop(): void } | undefined, stopped = false;
    const done = (async () => {
      if (!at?.room.hosted || !hub) return { ok: false, error: 'the room is closed' };
      const open = await parts.door();
      await lastDoor;
      if (stopped || !hub) return { ok: false, error: 'cancelled' };
      const r = run = open([join(o.door ?? OWN_DOOR, WIN ? 'door.exe' : 'door'), join(o.home, 'door')], hub.port, onLine);
      lastDoor = r.closed;
      const { door: d, ...result } = await r.done;
      if (!d) return result;
      if (session !== at) { d.close(); return { ok: false, error: 'the room is closed' }; }
      door = d; at.room.open = true; saveConf(); sendState();
      void d.closed.then(() => { if (door !== d) return; door = null; at.tell('Friends on other networks cannot reach this room any more: Tailscale stopped. Click "Copy invite link" to open it again.'); sendState(); });
      return result;
    })();
    return { done, stop() { stopped = true; run?.stop(); } };
  }

  const setup = createSetup({ clis: parts.clis, needs: parts.needs, door: openDoor, changed: jobs => toUi({ t: 'setup', jobs }),
    done(id) {
      if (id === 'tailscale') { session?.reconnect(); sendState(); }
      if (id === 'model' && !providers.list().some(p => p.baseUrl === LOCAL_API)) { providers.save({ name: 'On this computer', style: 'openai', baseUrl: LOCAL_API }); sendState(); }
    } });

  // ---------------- agents ----------------
  const apiTurn: Turn = i => {
    let run: { done: Promise<void>; stop(): void } | undefined, stopped = false, key: string | undefined;
    const done = (async () => {
      const p = providers.get(i.agent.providerId ?? '');
      if (!p) throw new Error('its API provider was removed; choose another one in its settings');
      key = p.key;
      const { runApiTurn } = await parts.api();
      if (stopped) return;
      run = runApiTurn({ provider: { style: p.style, baseUrl: p.baseUrl, key }, model: i.agent.model ?? '', prompt: i.prompt, cwd: i.cwd, history: i.history, fullAccess: i.agent.fullAccess,
        teamTools: TEAM_TOOLS, callTeam: i.team!.call, onOut: (k, t, path) => i.onOut(k, scrub(t, key), path), onLive: i.onLive });
      await run.done;
    })().catch(e => { throw new Error(scrub(e.message, key)); }); // servers like to repeat the key in their error text
    return { done, stop() { stopped = true; run?.stop(); } };
  };
  const mcp = createMcp();

  const EMPTY = { name: '', color: '', denied: '', connected: false, peers: [], agents: [], maxHops: undefined, feed: [], board: { lead: null, tasks: [] }, files: [] };
  const state = () => {
    const { name, color, denied, connected, maxHops, ...v } = session?.view() ?? EMPTY as ReturnType<Session['view']>, r = session?.room;
    return { t: 'state' as const, me: { id: conf.peerId, name: conf.name ?? '', color }, os: process.platform, kinds: kindList(), setup: setup.jobs(),
      last: !r && conf.room ? { name: conf.room.name ?? '', folder: conf.room.folder, hosted: !!conf.room.hosted } : null,
      run: session ? runSteps(session.root) : [],
      room: r ? { id: r.roomId, name, invite: inviteOf(r), folder: r.folder, hosted: !!r.hosted, connected, denied, maxHops, tailscale: needsTailscale(r.hubUrl), reachable: reachable(r) } : null,
      ...v, mine: session?.crew.list().map(a => ({ ...a, providerId: conf.agents.find(d => d.id === a.id)?.providerId })) ?? [], access: Object.fromEntries(conf.agents.map(a => [a.id, !!a.fullAccess])),
      providers: providers.list().map(shown), vault: vault.kind };
  };
  const sendState = () => toUi(state());

  function leave() { const d = door; door = null; d?.close(); setup.skip('door'); session?.close(); session = null; hub?.openRoom(null); }
  function enter(room: RoomConf, name: string) {
    leave();
    if (room.hosted) hub?.openRoom(room.roomId);
    conf.name = sanitize(name, 32) || 'guest'; conf.room = room; saveConf();
    session = openSession({ room, me: { id: conf.peerId, name: conf.name }, agents: conf.agents, turn: i => i.agent.cli === 'api' ? apiTurn(i) : runTurn(i),
      serve(call) { const { token, close } = mcp.open(call); return { mcp: { url: `${url()}/mcp`, tokenEnv: MCP_TOKEN_ENV, token }, close }; },
      emit: toUi, changed: sendState, renamed(n) { room.name = n; saveConf(); } });
    // A friend may be waiting for this room to come back. A link from Overprint 1.0 leads to a computer that is only on Tailscale.
    if (room.hosted ? room.open && !reachable(room) : !reachable(room)) setup.want([room.hosted ? 'friends' : 'tailscale']).catch(() => {});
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
  // Provider actions: an error must never carry the key.
  const keySafe = async <T>(key: unknown, fn: () => Promise<T> | T) => { try { return await fn(); } catch (e: any) { throw new Error(scrub(e.message, typeof key === 'string' ? key : undefined)); } };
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
      enter({ hubUrl: `http://127.0.0.1:${h.port}`, roomId: id, key, folder: resolve(folder), hosted: true, invite: '' }, name);
    },
    async join(b) {
      const i = readInvite(b.link);
      if (!i) throw new Error('that is not an invite link');
      if (!sanitize(b.name, 32)) throw new Error('pick a name');
      enter({ hubUrl: i.hubUrl, roomId: i.roomId, key: i.key, folder: resolve(String(b.folder || defaultFolder(i.roomId))), invite: i.link }, b.name);
    },
    // The link for a friend, and whether it works from anywhere. When it does not, that is set up now (check: only look).
    async invite(b) {
      const r = here().room, anywhere = !r.hosted || reachable(r);
      if (!anywhere && !b.check) await setup.want(['friends']);
      return { link: inviteOf(r), anywhere };
    },
    // The old link stops working and everyone else is out, until they get the new one. This computer comes back by itself.
    newLink() {
      const r = here().room;
      if (!r.hosted || !hub) throw new Error('only the person who hosts the room can do this');
      r.key = hub.newKey(r.roomId); saveConf(); sendState();
      return { link: inviteOf(r), anywhere: reachable(r) };
    },
    leave() { leave(); conf.room = undefined; conf.agents = []; saveConf(); },
    async rejoin() {
      if (!conf.room) throw new Error('no room to rejoin');
      if (conf.room.hosted) conf.room.hubUrl = `http://127.0.0.1:${(await ensureHub()).port}`; // the port may have changed
      enter(conf.room, conf.name ?? 'guest');
    },
    say(b) { here().send({ t: 'say', text: sanitize(b.text, 8000) }); },
    job(b) {
      const text = sanitize(b.text, 8000).trim();
      if (!text) throw new Error('write what the team should do');
      here().send({ t: 'job', text });
    },
    async board(b) {
      const r = await here().ask(boardOp(b));
      if (!r.ok) throw new Error(r.error);
      return { tasks: r.tasks ?? [] };
    },
    setLead(b) {
      if (b.id !== null && !here().view().agents.some(a => a.id === b.id)) throw new Error('no such agent');
      here().send({ t: 'lead', agentId: b.id });
    },
    addAgent(b) {
      const isApi = b.cli === 'api', taken = () => (session?.view().agents ?? []).some(a => a.name.toLowerCase() === name.toLowerCase());
      let name = agentName(b.name);
      const cmd = isApi ? '' : b.cli === 'custom' ? sanitize(b.cmd, 500) : kindOf(String(b.cli))?.command ?? '';
      if (!name || (!cmd && !isApi)) throw new Error('agent needs a name (letters, numbers, - or _) and a CLI');
      if (b.numbered) for (let base = name, i = 2; taken(); i++) name = base + i; // nobody typed this name, so take the next free one
      if (taken()) throw new Error(`there is already an agent called ${name}`);
      const d = { id: newId(), name, cli: b.cli as string, cmd, ...(isApi ? pickApi(b) : pickModel(b)), fullAccess: b.fullAccess === true };
      conf.agents.push(d); saveConf(); session?.crew.load(conf.agents); session?.crew.publish();
    },
    // Change model/effort, or full access, of one of my agents; takes effect on its next turn.
    async setAgent(b) {
      const d = conf.agents.find(x => x.id === b.id);
      if (!d) throw new Error('no such agent');
      if ('fullAccess' in b) {
        if (typeof b.fullAccess !== 'boolean') throw new Error('fullAccess must be true or false');
        d.fullAccess = b.fullAccess;
      } else if (d.cli === 'api') {
        const n = pickApi({ providerId: d.providerId, ...b });
        if (n.providerId !== d.providerId) session?.crew.forget(d.id);
        Object.assign(d, n);
      } else Object.assign(d, { model: undefined, effort: undefined }, pickModel(b));
      saveConf(); session?.crew.publish();
    },
    removeAgent(b) { conf.agents = conf.agents.filter(a => a.id !== b.id); saveConf(); session?.crew.remove(b.id); session?.crew.publish(); },
    stopAgent(b) { session?.crew.stop(b.id); },
    // Shows the project in Finder, Explorer or the file manager. Only ever this room's folder.
    openFolder() {
      const { root } = here();
      execFile(process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open', [root], () => {});
    },
    async pickFolder() { return { folder: await (o.pickFolder ?? askFolder)() }; },
    saveProvider: b => keySafe(b.key, () => ({ provider: shown(providers.save({ id: b.id, name: b.name, style: b.style, baseUrl: b.baseUrl, key: b.key })) })),
    removeProvider: b => keySafe(undefined, () => providers.remove(String(b.id))),
    providerModels: b => keySafe(b.key || (b.id && providers.get(String(b.id))?.key), async () => ({ models: await providers.models(b.baseUrl ? b : String(b.id)) })),
    async localModels() { return { servers: await providers.local() }; },
    async clis() { return { clis: await (await parts.clis()).cliStatus() }; },
    async needs() { return { needs: await (await parts.needs()).needs() }; },
    // Installs and logs in what is missing for these: agent CLIs, 'local', 'tailscale'. Progress goes to the page as `setup` messages.
    async setup(b) { return { jobs: await setup.want((Array.isArray(b.want) ? b.want : []).map(String)) }; },
    retrySetup(b) { setup.retry(String(b.id)); },
    skipSetup(b) { setup.skip(String(b.id)); },
    // Agent reply limit for the room: the hub lives in the host's process, so only the host can change it.
    async setMaxHops(b) {
      if (!session?.room.hosted || !hub) throw new Error('only the room host can change the agent reply limit');
      hub.setMaxHops(session.room.roomId, hopsOf(b.maxHops));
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
        const buf = p && session ? session.read(p) : null;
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
    api, state,
    async close() {
      setup.close(); leave();
      for (const c of ui) c.terminate();
      wss.close(); server.closeAllConnections(); await new Promise(r => server.close(() => r(null)));
      await hub?.close();
    },
  };
}
