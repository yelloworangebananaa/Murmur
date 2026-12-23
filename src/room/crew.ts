// This computer's agents in the room. Each one queues the messages that woke it and runs them as one turn of its
// CLI (prompt.ts says what it is told). "PLAN:"/"CLAIM:" lines in its output become its status.
// The turn runner is injected: agent.ts runTurn for real, a fake in tests.
import { sep } from 'node:path';
import { launch, type runTurn } from './agent.ts';
import { hasTools, type Mcp } from './kinds.ts';
import { okPath } from './paths.ts';
import { prompt } from './prompt.ts';
import type { AgentInfo, PeerMsg, WakeAs } from './wire.ts';
import type { BoardOp, BoardView } from './board.ts';
import { liveSender } from './live.ts';
import { lineOps, type RoomView, type TeamCall } from './tools.ts';

export type { RoomView } from './tools.ts';
export type AgentDef = { id: string; name: string; cli: string; cmd: string; model?: string; effort?: string; fullAccess?: boolean; providerId?: string };
// now: a person is waiting for this, so it stops a turn that is running. begun: its turn was stopped that way.
export type Msg = { from: string; text: string; hops: number; seq?: number; as?: WakeAs; now?: boolean; begun?: boolean };
// The turn an agent is in. stop: set while the program runs; after that the turn only waits for the board to hear its last
// lines. cut: the person it was stopped for. halt: its owner pressed Stop. task: board number it works on; given: the one it is handing over.
type Work = { batch: Msg[]; stop?: () => void; cut?: string; halt?: boolean; task?: number; given?: number; acts: Promise<unknown>[] };
// def belongs to the caller, who may change it; that counts from the next turn. history: an API agent's conversation, in memory only.
type Run = { def: AgentDef; status: 'idle' | 'working' | 'stopped'; doing?: string; claims: string[]; queue: Msg[]; work?: Work; sid?: string; seen?: number; history: unknown[] };
// Team access for one turn: over MCP, or called directly by an API agent. close() ends it with the turn.
export type Team = { mcp?: Mcp; call: TeamCall; close(): void };
export type Turn = (o: Parameters<typeof runTurn>[0] & { agent: AgentDef; history: unknown[]; team?: Team }) => { done: Promise<void>; stop(): void };
type Result = { ok: boolean; error?: string };

export function createCrew(o: { turn: Turn; room(): RoomView; send(m: PeerMsg): void; op?(agentId: string, op: BoardOp): Promise<Result>; team?(a: AgentDef, hops: number): Team; shares?(path: string): boolean | Promise<boolean> }) {
  const agents = new Map<string, Run>();
  const list = (): AgentInfo[] => [...agents.values()].map(({ def: d, ...a }) => ({ id: d.id, name: d.name, cli: d.cli, model: d.model, effort: d.effort, status: a.status,
    doing: a.doing ?? (a.status === 'working' ? 'thinking' : undefined), claims: a.claims, ...(a.seen === undefined ? {} : { seen: a.seen }) }));
  const publish = () => o.send({ t: 'agents', list: list() });
  const tell = (a: Run, kind: 'agent' | 'tool' | 'error', text: string, hops = 0, path?: string) => o.send({ t: 'feed', agentId: a.def.id, kind, text, hops, ...(path ? { path } : {}) });

  function track(a: Run, w: Work, text: string) {
    const plan = /^PLAN:\s*(.+)$/im.exec(text)?.[1];
    const claim = /^CLAIM:\s*(.+)$/im.exec(text)?.[1];
    if (plan) a.doing = plan.slice(0, 200);
    if (claim) a.claims = claim.split(',').map(s => s.trim()).filter(Boolean).slice(0, 30);
    if (plan || claim) publish();
    if (!hasTools(a.def.cli)) for (const op of lineOps(text)) w.acts.push(act(a, op).then(r => { if (!r.ok) tell(a, 'error', `Board: ${r.error}`); }));
  }
  // A board operation by one of my agents.
  async function act(a: Run, op: BoardOp): Promise<Result> {
    const w = a.work;
    if (w && op.op === 'assign' && op.task === w.task) { w.given = op.task; w.task = undefined; } // giving it away on purpose must not stop its turn
    const r = o.op ? await o.op(a.def.id, op) : { ok: false, error: 'not connected to the room' };
    if (w) w.given = undefined;
    return r;
  }
  function own(a: Run, b?: BoardView) {
    if (a.queue.some(m => m.begun)) return; // its task waits while it splits a new job, so losing the task must not stop this turn
    const t = b?.tasks.find(t => t.status === 'doing' && t.owner?.id === a.def.id);
    if (a.work && t && t.n !== a.work.given) { a.work.task = t.n; a.doing ??= t.title.slice(0, 200); }
  }
  // What the next turn works on: everything queued, together. A new job is the exception: it is split in a turn of its own,
  // so the other agents can start, and what the agent was stopped in stays queued for the turn after it.
  function next(a: Run) {
    const later = a.queue.some(m => m.as === 'job' && !m.begun) ? a.queue.filter(m => m.begun) : [];
    const batch = a.queue.filter(m => !later.includes(m));
    a.queue = later;
    return batch;
  }
  async function run(a: Run) {
    if (a.work) return;
    while (a.queue.length && agents.get(a.def.id) === a) {
      // The hop count of a turn is the highest of its messages.
      const batch = next(a), hops = Math.max(...batch.map(b => b.hops)), v = o.room(), here = v.cwd + sep, w: Work = a.work = { batch, acts: [] };
      a.status = 'working'; own(a, v.board); publish();
      const team = hasTools(a.def.cli) ? o.team?.(a.def, hops) : undefined, live = liveSender(o.send, a.def.id, here, undefined, o.shares);
      try {
        const turn = o.turn({ ...launch(a.def, { mcp: team?.mcp, resume: a.sid }), agent: { ...a.def }, history: a.history, team, prompt: prompt(a.def, batch, v, a.queue.length > 0), cwd: v.cwd, onSession: id => { a.sid = id; }, onLive: live.on,
          onOut: (kind, text, path) => {
            live.end();
            if (kind === 'agent') track(a, w, text);
            if (kind !== 'tool') return tell(a, kind, text, hops);
            tell(a, kind, text.replaceAll(here, ''), hops, path && okPath(path.startsWith(here) ? path.slice(here.length) : path) || undefined); // the room need not see where the folder is
          } });
        w.stop = turn.stop;
        await turn.done;
      } catch (e: any) { tell(a, 'error', e.message, hops); }
      w.stop = undefined; // over: from here on a message only queues
      live.end(); team?.close();
      await Promise.all(w.acts); // the next prompt is built from the board, so its last lines must have landed
      // What it was doing goes back in front of the answer. Stop, pressed meanwhile, wins.
      if (w.cut && !w.halt) a.queue.unshift(...batch.map(b => ({ ...b, begun: true })));
      // "idle" only when nothing is queued: the hub takes it to mean the work is over.
      a.status = w.halt ? 'stopped' : a.queue.length ? 'working' : 'idle';
      a.work = a.doing = undefined; a.claims = []; publish();
    }
  }

  return {
    list, publish,
    load(defs: AgentDef[]) { for (const def of defs) if (!agents.has(def.id)) agents.set(def.id, { def, status: 'idle', claims: [], queue: [], history: [] }); },
    // Starts the agent's conversation over: another API may not understand the old one.
    forget(id: string) { const a = agents.get(id); if (a) a.history.length = 0; },
    // Credit for a file edit: the one agent working right now, if exactly one is.
    busy() { const w = [...agents.values()].filter(a => a.status === 'working'); return w.length === 1 ? w[0].def.name : undefined; },
    wake(id: string, m: Msg) {
      const a = agents.get(id), w = a?.work;
      if (!a) return;
      if (m.seq !== undefined) a.seen = m.seq;
      a.queue.push(m); a.queue.splice(0, a.queue.length - 20);
      // A turn can take many minutes. A person does not wait for the end of it; other agents and the board do.
      if (m.now && w?.stop && !w.cut && !w.halt) {
        w.cut = m.from; tell(a, 'tool', m.as === 'job' ? `Paused to split the new job from ${m.from}` : `Paused to answer ${m.from}`);
        w.stop();
      }
      void run(a);
    },
    act(id: string, op: BoardOp) { const a = agents.get(id); return a ? act(a, op) : Promise.resolve({ ok: false, error: 'no such agent' } as Result); },
    // The board changed. An agent that lost its task (moved, removed, or freed while this computer was offline) stops, so
    // two agents never do the same work. back: just reconnected, so first try to take a freed task back.
    board(b: BoardView, back = false) {
      for (const a of agents.values()) {
        const w = a.work, t = b.tasks.find(t => t.n === w?.task);
        if (!w) continue;
        if (w.task !== undefined && t?.owner?.id !== a.def.id) {
          if (back && t?.status === 'todo' && !t.owner && !t.needsPerson) { void act(a, { op: 'take', task: t.n }); continue; }
          tell(a, 'tool', `Stopped: #${w.task} is not mine any more`);
          w.task = undefined; w.stop?.();
        } else if (t && t.status !== 'doing') w.task = undefined;
        own(a, b);
      }
    },
    // Pressed by its owner: the agent stays off until someone gives it something to do.
    stop(id: string) { const a = agents.get(id); if (!a) return; a.queue = []; if (a.work) { a.work.halt = true; a.work.stop?.(); } },
    remove(id: string) { agents.get(id)?.work?.stop?.(); agents.delete(id); },
    clear() { for (const a of agents.values()) a.work?.stop?.(); agents.clear(); },
  };
}
