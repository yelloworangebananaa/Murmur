// One open room on this computer: its connection to the hub, the folder it keeps in step, what everyone says and does
// there, and this computer's agents in it. Leaving the room closes the session, and everything about that room goes with
// it: an answer or a file that is still on its way finds nobody.
import { WebSocket } from 'ws';
import { newId } from '../shared.ts';
import { connect as wireConnect, hangUpWhenSilent, MAX_FRAME, type Channel, type Ev, type HubMsg, type PeerMsg, type Reply, type UiMsg } from './wire.ts';
import { folderSync, fsDisk } from './sync.ts';
import { createCrew, type AgentDef, type Turn } from './crew.ts';
import { teamCall, type TeamCall } from './tools.ts';
import type { Mcp } from './kinds.ts';
import type { BoardOp, BoardView } from './board.ts';

export type RoomConf = { name?: string; hubUrl: string; roomId: string; key: string; folder: string; hosted?: boolean; open?: boolean; invite: string }; // open: friends were invited, so it gets its web address again
const REPLY_MS = 15_000, CONNECT_MS = 10_000, RETRY_MS = 2000, FEED_KEEP = 300;

// changed: the page needs the whole state again; smaller news goes to `emit`. serve: puts an agent's team tools where its CLI can call them.
export function openSession(o: { room: RoomConf; me: { id: string; name: string }; agents: AgentDef[]; turn: Turn; serve(call: TeamCall): { mcp: Mcp; close(): void };
  emit(m: UiMsg): void; changed(): void; renamed(name: string): void }) {
  // away: no connection yet, or lost. syncing: in the room, folder not settled. on: the room also knows this computer's agents.
  let phase: 'away' | 'syncing' | 'on' | 'closed' = 'away', denied = '';
  let ws: WebSocket | null = null, ch: Channel<HubMsg> | null = null, retry: NodeJS.Timeout | undefined;
  let name = '', color = '', board: BoardView = { lead: null, tasks: [] }, presence: { peers: any[]; agents: any[]; maxHops?: number | null } = { peers: [], agents: [] };
  // Notes are for the person at this computer only. The room's history does not have them, so they are added to it again.
  let feed: Ev[] = []; const notes: Ev[] = [];

  const online = () => phase === 'syncing' || phase === 'on';
  const send = (m: PeerMsg) => { if (online()) ch?.send(m); };
  function tell(text: string) {
    if (phase === 'closed') return;
    const ev: Ev = { id: newId(), at: Date.now(), kind: 'note', from: 'overprint', fromKind: 'system', text };
    notes.push(ev); feed.push(ev); o.emit({ t: 'feed', ev });
  }
  const unread = (e: Error) => tell(`Overprint cannot read the project folder, so nothing is shared right now (${e.message}). Check that the folder is still there, then open the room again.`);

  // Board operations wait for the hub's answer.
  const waiting = new Map<string, (r: Reply) => void>();
  const drop = () => { for (const f of [...waiting.values()]) f({ t: 'reply', rid: '', ok: false, error: 'the connection to the room was lost' }); };
  function ask(op: BoardOp, agentId?: string) {
    if (!online()) return Promise.resolve<Reply>({ t: 'reply', rid: '', ok: false, error: 'not connected to the room' });
    return new Promise<Reply>(res => {
      const rid = newId(), end = (r: Reply) => { clearTimeout(t); waiting.delete(rid); res(r); };
      const t = setTimeout(end, REPLY_MS, { t: 'reply', rid, ok: false, error: 'the room did not answer' });
      waiting.set(rid, end);
      send({ t: 'board', rid, ...(agentId ? { agentId } : {}), op });
    });
  }

  const disk = fsDisk(o.room.folder, o.room.roomId, tell);
  const view = () => ({ name, me: o.me.name, peers: presence.peers, agents: presence.agents, feed, cwd: disk.root, board });
  const crew = createCrew({ turn: o.turn, send, room: view, op: (id, op) => ask(op, id), shares: disk.shares,
    team(a, hops) {
      const call = teamCall({ me: a, view, op: op => crew.act(a.id, op), say: text => send({ t: 'feed', agentId: a.id, kind: 'agent', text, hops }) });
      return a.cli === 'api' ? { call, close() {} } : { call, ...o.serve(call) };
    } });
  crew.load(o.agents);
  const sync = folderSync(disk, { send, emit: o.emit, who: () => ({ agent: crew.busy(), name: o.me.name, color }) });
  disk.watch(paths => { sync.local(paths).catch(unread); });

  function receive(m: HubMsg) {
    switch (m.t) {
      case 'file': void sync.remote(m); break;
      case 'synced': {
        const at = ws;
        phase = 'syncing';
        sync.synced().then(() => { if (ws !== at || !online()) return; crew.publish(); phase = 'on'; crew.board(board, true); o.changed(); }).catch(unread);
        break;
      }
      case 'board': board = m.board; o.emit(m); if (phase === 'on') crew.board(board); break;
      case 'reply': waiting.get(m.rid)?.(m); break;
      case 'history': feed = [...m.feed, ...notes]; o.changed(); break;
      case 'feed': feed.push(m.ev); if (feed.length > FEED_KEEP) feed.shift(); o.emit(m); break;
      case 'live': o.emit(m); break;
      case 'presence': {
        const first = !presence.peers.length;
        presence = { peers: m.peers, agents: m.agents, maxHops: m.maxHops }; o.emit({ t: 'presence', ...presence });
        if (first) o.changed();
        break;
      }
      case 'wake': crew.wake(m.agentId, { from: m.from, text: m.text, hops: m.hops, seq: m.seq, as: m.as, now: m.now }); break;
    }
  }
  function connect() {
    clearTimeout(retry);
    if (phase === 'closed') return;
    // An address on a network this computer is not on yet may never answer; give up on it in time to try again.
    const sock = ws = new WebSocket(o.room.hubUrl.replace(/^http/, 'ws') + '/ws', { maxPayload: MAX_FRAME, handshakeTimeout: CONNECT_MS });
    sock.on('close', () => {
      if (ws !== sock) return;
      phase = 'away'; ch = null; drop(); sync.offline(); o.changed();
      if (!denied) retry = setTimeout(connect, RETRY_MS);
    });
    sock.on('error', () => {});
    hangUpWhenSilent(sock);
    wireConnect(sock, o.room.roomId, o.room.key, { peerId: o.me.id, name: o.me.name, folder: disk.root, os: process.platform }).then(c => {
      if (ws !== sock || !c) return; // the room was left meanwhile, or the connection failed (close retries)
      if ('denied' in c) { denied = c.denied; o.changed(); return sock.close(); }
      ch = c.ch; color = c.welcome.color; denied = '';
      if (name !== c.welcome.room.name) o.renamed(name = c.welcome.room.name);
      sync.welcome();
      c.ch.on(m => { if (ws === sock) receive(m); });
    });
  }
  connect();

  const need = () => { if (!online()) throw new Error('not connected to the room'); };
  return {
    room: o.room, root: disk.root, crew, tell,
    view: () => ({ name, color, denied, connected: online() && presence.peers.length > 0, ...presence, feed, board, files: sync.paths() }),
    read: disk.read, ask,
    send(m: PeerMsg) { need(); send(m); }, // for a person, who must know when it did not go out
    reconnect() { if (phase === 'away' && !denied) { const old = ws; connect(); old?.terminate(); } },
    close() {
      phase = 'closed'; clearTimeout(retry);
      const s = ws; ws = null; crew.clear(); s?.close();
      sync.offline(); // a change still on its way must not reach the next room
      disk.close(); drop();
    },
  };
}
export type Session = ReturnType<typeof openSession>;
