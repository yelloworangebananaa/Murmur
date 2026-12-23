// One room's domain, no sockets: live files (3-way merge when two people edit the same file at once), the shared
// feed where humans and agents talk, and who is here. Every method returns addressed messages for the hub to deliver.
import { diff3Merge, diffComm } from 'node-diff3';
import { newId, sha256, sanitize, safeRelPath, denied } from '../shared.ts';
import { Board, type Mate } from './board.ts';
import { okHops, type Ev, type AgentInfo, type Hello, type HubMsg, type PeerMsg, type WakeAs } from './wire.ts';

export type { Ev } from './wire.ts';
export const MAX_FILE = 2 << 20, MAX_HOPS = 4; // MAX_HOPS: default agent reply limit for new rooms
const COLORS = ['#2f5fd0', '#ff5c9e', '#ffc917', '#00a19b', '#ff7a2e', '#7b4bc9', '#c92a22', '#8cc63e']; // spot inks, one per person
const FEED_KEEP = 1000, RECENT_KEEP = 4000, MAX_FILES = 20000, POSTS_PER_10S = 120, LIVE_PER_10S = 600;

export type FileRec = { b64: string; hash: string; by: string; at: number };
export type Member = Hello & { id: string; color: string; agents: AgentInfo[]; win: number; posts: number; live: number;
  sent: Map<string, number> }; // agent id -> number of the last wake sent to it
// to: only that member; otherwise everyone in the room except `except`.
export type Out = { to?: Member; except?: Member; m: HubMsg };

// Never synced: git internals, Overprint state, secrets, and agent CLI config (a friend could otherwise plant hooks,
// MCP servers or permission rules that run commands on your computer the next time your agent starts).
// Case-folded and trailing dots/spaces dropped: on macOS/Windows ".GIT" or ".git." is the same folder as ".git".
// ponytail: denylist of known CLIs; add new agent CLIs' config names here.
const BLOCKED = new Set(['.git', 'git~1', '.overprint', '.murmur', '.claude', '.codex', '.gemini', '.opencode', '.mcp.json', 'opencode.json', 'opencode.jsonc', '.aider.conf.yml']);
export const blockedPath = (p: string) => {
  const parts = p.split('/').map(x => x.toLowerCase().replace(/[. ]+$/, ''));
  return parts.some(x => BLOCKED.has(x) || x.includes(':')) || denied(parts.join('/'));
};

// Three-way merge of text, line by line; null for binary. Conflicts come back with the same markers `git merge-file`
// writes, without needing git. latin1 keeps every byte as it was, whatever the file's encoding.
const rows = (b: Buffer) => b.toString('latin1').split(/(?<=\n)/).filter(Boolean);
export function merge3(cur: Buffer, base: Buffer, inc: Buffer): { out: Buffer; clean: boolean } | null {
  if ([cur, base, inc].some(b => b.includes(0))) return null;
  let clean = true;
  const nl = (s: string) => !s || s.endsWith('\n') ? s : s + '\n';
  const mark = (a: string[], b: string[]) => { clean = false; return `<<<<<<< theirs\n${nl(a.join(''))}=======\n${nl(b.join(''))}>>>>>>> yours\n`; };
  const out = diff3Merge(rows(cur), rows(base), rows(inc)).map(r => {
    if (r.ok) return r.ok.join('');
    // Lines both sides agree on stay outside the markers, except short gaps between two conflicts (same rule as git).
    let text = '', a: string[] = [], b: string[] = [];
    const parts = diffComm(r.conflict.a, r.conflict.b);
    parts.forEach((p, i) => {
      if (!p.common) { a.push(...p.buffer1); b.push(...p.buffer2); return; }
      if (a.length + b.length && i < parts.length - 1 && (p.common.length <= 3 || !/[A-Za-z0-9]/.test(p.common.join('')))) { a.push(...p.common); b.push(...p.common); return; }
      if (a.length + b.length) text += mark(a, b);
      a = []; b = []; text += p.common.join('');
    });
    return a.length + b.length ? text + mark(a, b) : text;
  }).join('');
  const buf = Buffer.from(out, 'latin1');
  return buf.length <= MAX_FILE ? { out: buf, clean } : null;
}

export class Room {
  peers = new Map<string, Member>();
  recent: Map<string, string>; // hash -> b64 of recent versions, the merge bases
  private out: Out[] = [];
  private seq = 0; // wakes sent
  board: Board;
  id: string; name: string; key: string; files: Record<string, FileRec>; feed: Ev[];
  maxHops: number | null; // agent-to-agent replies before a pause; null = unlimited. Only the host changes it.
  constructor(r: { id: string; name: string; key: string; files?: Record<string, FileRec>; feed?: Ev[]; maxHops?: number | null; board?: unknown }) {
    this.board = new Board(r.board);
    this.id = r.id; this.name = r.name; this.key = r.key; this.files = r.files ?? {}; this.feed = r.feed ?? [];
    this.maxHops = okHops(r.maxHops) === undefined ? MAX_HOPS : r.maxHops!;
    this.recent = new Map(Object.values(this.files).map(x => [x.hash, x.b64]));
  }
  toJSON() { return { id: this.id, name: this.name, key: this.key, maxHops: this.maxHops, files: this.files, feed: this.feed.slice(-500), board: this.board }; }

  setMaxHops(n: number | null): Out[] {
    if (okHops(n) === undefined) throw new Error('agent reply limit must be a whole number from 0 to 1000, or unlimited');
    this.maxHops = n;
    this.presence();
    this.post({ kind: 'note', from: 'overprint', fromKind: 'system', text: `Agent reply limit set to ${n ?? 'unlimited'} by the host.` });
    return this.flush();
  }

  // A peer with the same id (same computer, reconnecting) replaces the old one; the hub closes the old socket.
  join(h: Hello): [Member, Out[]] {
    const taken = new Set([...this.peers.values()].map(x => x.color));
    const p: Member = { ...h, id: h.peerId, color: COLORS.find(c => !taken.has(c)) ?? COLORS[this.peers.size % COLORS.length], agents: [], win: 0, posts: 0, live: 0, sent: new Map() };
    this.peers.set(p.id, p);
    const to = (m: HubMsg) => this.out.push({ to: p, m });
    to({ t: 'welcome', room: { id: this.id, name: this.name }, color: p.color });
    for (const [path, f] of Object.entries(this.files)) to({ t: 'file', path, hash: f.hash, b64: f.b64, by: f.by, snapshot: true });
    to({ t: 'board', board: this.board.view() });
    to({ t: 'synced', paths: Object.keys(this.files) });
    to({ t: 'history', feed: this.feed.slice(-300) });
    this.presence();
    this.post({ kind: 'note', from: 'overprint', fromKind: 'system', text: `${p.name} joined` });
    this.team(); // a computer that reconnected starts without agents, so its old work is freed until it takes it back
    return [p, this.flush()];
  }
  leave(p: Member): Out[] {
    if (this.peers.get(p.id) !== p) return [];
    this.peers.delete(p.id);
    this.presence();
    this.post({ kind: 'note', from: 'overprint', fromKind: 'system', text: `${p.name} left` });
    this.team();
    return this.flush();
  }
  receive(p: Member, m: PeerMsg): Out[] {
    // Files skip the post cap on purpose: a (re)connect pushes a whole folder at once, and a capped file would be
    // dropped silently while the sender already counts it as synced. Files are bounded by MAX_FILE/MAX_FILES instead.
    // ponytail: a key holder can still spam stale-base edits, each a sync git merge (<=3 s); rate-limit merges if abused.
    if (m.t === 'file') { this.file(p, m); return this.flush(); }
    const now = Date.now();
    if (now - p.win > 10_000) { p.win = now; p.posts = p.live = 0; }
    // Drafts have their own, larger allowance, so that typing never costs an agent a real message. A lost piece is harmless.
    if (m.t === 'live') {
      if (++p.live <= LIVE_PER_10S && p.agents.some(a => a.id === m.agentId) && (m.path === undefined || (safeRelPath(m.path) === m.path && !blockedPath(m.path)))) this.all(m);
      return this.flush();
    }
    // Chat/agent spam cap. Status still counts but is never dropped: the board would wait forever for a lost "idle".
    if (++p.posts > POSTS_PER_10S && m.t !== 'agents') {
      if (m.t === 'board') this.reply(p, m.rid, 'too many messages at once; try again in a few seconds');
      return this.flush();
    }
    if (m.t === 'agents') {
      // An id already used by someone else would let this computer act for their agent.
      const others = new Set([...this.peers.values()].flatMap(x => x === p ? [x.id] : [x.id, ...x.agents.map(a => a.id)]));
      p.agents = m.list.filter(a => !others.has(a.id));
      this.presence(); this.team();
    } else if (m.t === 'board') {
      const a = m.agentId ? p.agents.find(x => x.id === m.agentId) : undefined;
      if (m.agentId && !a) this.reply(p, m.rid, 'that is not one of your agents');
      else {
        let tasks, error: string | undefined;
        try { tasks = this.board.apply(m.op, a ? { id: a.id, name: a.name, person: false } : { id: p.id, name: p.name, person: true }, this.mates()); } catch (e: any) { error = e.message; }
        this.effects();
        this.out.push({ to: p, m: { t: 'reply', rid: m.rid, ok: !error, ...(error ? { error } : { tasks }) } });
      }
    } else if (m.t === 'lead') {
      try { this.board.setLead(m.agentId, this.mates()); } catch { return this.flush(); } // the agent just left
      this.effects();
    } else if (m.t === 'job') {
      this.post({ kind: 'chat', from: p.name, fromKind: 'human', color: p.color, text: m.text }, false);
      const lead = this.board.leader(this.mates());
      this.board.person(lead ? [lead.id] : []);
      if (lead) this.wake(lead.id, p.name, m.text, 0, 'job');
      else this.post({ kind: 'note', from: 'overprint', fromKind: 'system', text: 'No agent is in the room yet. Add one, then give the job again.' });
    } else {
      const a = m.agentId ? p.agents.find(x => x.id === m.agentId) : undefined;
      if (m.agentId && !a) return [];
      if (!a) this.board.person();
      const kind = a ? (['agent', 'tool', 'error'].includes(m.kind!) ? m.kind as Ev['kind'] : 'agent') : 'chat';
      this.post({ kind, from: a ? a.name : p.name, fromKind: a ? 'agent' : 'human', color: p.color, agentId: a?.id, text: m.text, hops: a ? m.hops : 0 });
    }
    return this.flush();
  }

  // ---------------- board ----------------
  private mates(): Mate[] {
    return [...this.peers.values()].flatMap((p): Mate[] => [{ id: p.id, name: p.name, person: true }, ...p.agents.map(a => ({ id: a.id, name: a.name, cli: a.cli,
      idle: a.status === 'idle' && (!p.sent.has(a.id) || p.sent.get(a.id) === a.seen), stopped: a.status === 'stopped' && (!p.sent.has(a.id) || p.sent.get(a.id) === a.seen) }))]);
  }
  private team() { this.board.sync(this.mates()); this.effects(); }
  private effects() {
    const d = this.board.drain();
    if (d.changed) this.all({ t: 'board', board: this.board.view() }); // before the wakes: agents look their task up on it
    for (const text of d.notes) this.post({ kind: 'note', from: 'overprint', fromKind: 'system', text });
    for (const w of d.wakes) this.wake(w.agentId, 'overprint', w.text, 0, w.as);
  }
  private reply(to: Member, rid: string, error: string) { this.out.push({ to, m: { t: 'reply', rid, ok: false, error } }); }
  private wake(agentId: string, from: string, text: string, hops: number, as?: WakeAs) {
    const p = [...this.peers.values()].find(x => x.agents.some(a => a.id === agentId));
    if (!p) return;
    p.sent.set(agentId, ++this.seq);
    this.out.push({ to: p, m: { t: 'wake', agentId, from, text, hops, seq: this.seq, ...(as ? { as } : {}) } });
  }

  private flush() { const o = this.out; this.out = []; return o; }
  private all(m: HubMsg, except?: Member) { this.out.push({ m, except }); }
  private agentsOf() { return [...this.peers.values()].flatMap(p => p.agents.map(a => ({ ...a, owner: p.name, peerId: p.id, color: p.color }))); }
  private presence() { this.all({ t: 'presence', peers: [...this.peers.values()].map(p => ({ id: p.id, name: p.name, color: p.color, folder: p.folder, os: p.os })), agents: this.agentsOf(), maxHops: this.maxHops }); }
  private remember(hash: string, b64: string) {
    this.recent.delete(hash); this.recent.set(hash, b64);
    if (this.recent.size > RECENT_KEEP) this.recent.delete(this.recent.keys().next().value!);
  }

  private post(e: Omit<Ev, 'id' | 'at'>, mentions = true): void {
    const ev: Ev = { ...e, id: newId(), at: Date.now(), text: sanitize(e.text, 8000) };
    // @Name or @all wakes those agents on their owner's computer; agent-to-agent chains stop after maxHops.
    const names = [...ev.text.matchAll(/@([A-Za-z0-9_-]+)/g)].map(m => m[1].toLowerCase());
    if (mentions && (ev.kind === 'chat' || ev.kind === 'agent') && names.length) {
      const hops = ev.fromKind === 'agent' ? (ev.hops ?? 0) + 1 : 0;
      const targets = this.agentsOf().filter(a => a.id !== ev.agentId && (names.includes('all') || names.includes(a.name.toLowerCase())));
      if (targets.length) ev.to = targets.map(a => a.name);
      if (targets.length && this.maxHops !== null && hops > this.maxHops) {
        this.feed.push(ev); this.all({ t: 'feed', ev });
        return this.post({ kind: 'note', from: 'overprint', fromKind: 'system', text: `Paused the agent back-and-forth after ${this.maxHops} replies. Mention an agent to continue.` });
      }
      if (ev.fromKind === 'human') this.board.person(targets.map(a => a.id)); // spoken to: worth trying again
      for (const a of targets) this.wake(a.id, ev.from, ev.text, hops, ev.fromKind === 'human' ? 'person' : undefined);
    }
    this.feed.push(ev);
    if (this.feed.length > FEED_KEEP) this.feed.splice(0, this.feed.length - FEED_KEEP);
    this.all({ t: 'feed', ev });
  }

  private file(p: Member, m: Extract<PeerMsg, { t: 'file' }>) {
    const path = safeRelPath(m.path);
    if (!path || blockedPath(path)) return;
    const cur = this.files[path];
    if (m.deleted) {
      if (!cur) return;
      delete this.files[path];
      return this.all({ t: 'file', path, deleted: true, by: p.name, color: p.color }, p);
    }
    let buf = Buffer.from(m.b64 ?? '', 'base64');
    if (buf.length > MAX_FILE || (!cur && Object.keys(this.files).length >= MAX_FILES)) return;
    let merged = false;
    if (cur && m.base !== cur.hash && cur.hash !== sha256(buf)) {
      // Someone else changed this file since the sender last saw it: merge both edits.
      // No base means both sides created the file independently: merge against an empty file.
      const base = typeof m.base === 'string' ? this.recent.get(m.base) : '';
      const res = base === undefined ? null : merge3(Buffer.from(cur.b64, 'base64'), Buffer.from(base, 'base64'), buf);
      if (res) { buf = res.out; merged = true; }
      this.post({ kind: 'note', from: 'overprint', fromKind: 'system', text: !res ? `${p.name} and ${cur.by} both edited ${path}; kept ${p.name}'s version.`
        : res.clean ? `Merged simultaneous edits to ${path} (${cur.by} + ${p.name}).` : `Conflict in ${path} between ${cur.by} and ${p.name}: conflict markers added, please fix.` });
    }
    const b64 = buf.toString('base64'), hash = sha256(buf);
    const by = p.agents.find(a => a.name === m.agent)?.name ?? p.name; // credit the agent that made the edit
    this.files[path] = { b64, hash, by, at: Date.now() };
    this.remember(hash, b64);
    this.all({ t: 'file', path, hash, b64, by, color: p.color }, merged ? undefined : p);
  }
}
