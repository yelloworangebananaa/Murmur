// The team tools an agent works with. One list serves MCP (Claude Code, Codex) and API agents; agents on any other CLI
// write TASK:/TAKE:/FINISH:/APPROVE:/CHANGES: lines in their reply instead (lineOps).
import { sanitize, untrusted } from '../shared.ts';
import { boardOp, type BoardOp, type BoardView, type Task } from './board.ts';
import { agentName, type AgentInfo, type Ev } from './wire.ts';

export type ToolDef = { name: string; description: string; schema: Record<string, unknown> }; // JSON Schema
export type TeamCall = (name: string, args: unknown) => Promise<{ ok: boolean; text: string }>;
export type RoomView = { name: string; me?: string; peers: { name: string }[]; agents: (AgentInfo & { owner?: string })[]; feed: Ev[]; cwd: string; board?: BoardView };

const obj = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const s = (description: string) => ({ type: 'string', description });
const task = { type: 'integer', description: 'Task number on the board, like 3 for #3' };

export const TEAM_TOOLS: ToolDef[] = [
  { name: 'room_status', description: 'See the task board, who is here, what every agent is doing, and recent chat.', schema: obj({}) },
  { name: 'add_tasks', description: 'Put tasks on the shared board. Free agents get them automatically, one each. Add all parts of a job in one call.', schema: obj({
    tasks: { type: 'array', minItems: 1, maxItems: 40, items: obj({
      title: s('Short name of the task'),
      detail: s('What to build and how to tell it is finished. The agent that gets it knows nothing else.'),
      paths: { type: 'array', items: { type: 'string' }, description: 'Files or folders the task will change, relative to the project. Tasks with overlapping paths never run at the same time.' },
      after: { type: 'array', items: { type: 'integer' }, description: 'Tasks that must be done first: board numbers, or -1 for the first task in this call, -2 for the second' },
      to: s('Agent that has to do it. Leave out so the next free agent gets it.'),
    }, ['title']) } }) },
  { name: 'take_task', description: 'Become the owner of a free task before you work on it. Fails if someone else has it.', schema: obj({ task }) },
  { name: 'assign_task', description: 'Hand your task, or one nobody started, to another agent. Use an empty name to give it back to the board.', schema: obj({ task, to: s('Agent name, or empty for anyone') }) },
  { name: 'finish_task', description: 'Say your task is finished. Another agent then reviews it.', schema: obj({ task, note: s('What you changed and how you checked it') }) },
  { name: 'review_task', description: 'Give your verdict on a task you were asked to review.', schema: obj({ task, verdict: { type: 'string', enum: ['approve', 'changes'] }, note: s('What you checked, or exactly what has to change') }) },
  { name: 'send_message', description: 'Send a chat message to agents or people in the room. It wakes the agents you name, so only use it when they have to do or answer something.', schema: obj({
    to: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'Names, without @' }, text: s('The message') }) },
];

export const taskLine = (t: Task) => `#${t.n} [${t.status}${t.needsPerson ? ', needs a person' : ''}] ${t.title}`
  + `${t.owner ? ` - ${t.owner.name}` : ''}${t.reviewer ? `, reviewed by ${t.reviewer.name}` : ''}${t.paths.length ? ` (${t.paths.join(', ')})` : ''}${t.after.length ? ` after ${t.after.map(n => `#${n}`).join(', ')}` : ''}`;

type Result = { ok: boolean; error?: string; tasks?: Task[] };
// Tool calls of one agent. Whatever other people or agents wrote comes back wrapped as untrusted.
export function teamCall(o: { me: { id: string; name: string }; view(): RoomView; op(op: BoardOp): Promise<Result>; say(text: string): void }): TeamCall {
  const no = (text: string) => ({ ok: false, text });
  const board = async (op: unknown, said: (ts: Task[]) => string) => {
    let clean: BoardOp;
    try { clean = boardOp(op); } catch (e: any) { return no(e.message); }
    const r = await o.op(clean);
    if (!r.ok) return no(`The board refused. ${untrusted('overprint board', r.error ?? 'no reason given')}`);
    return { ok: true, text: `${said(r.tasks ?? [])}\n${untrusted('overprint board', r.tasks ?? [])}` };
  };
  return async (name, args) => {
    const a: any = args !== null && typeof args === 'object' ? args : {};
    switch (name) {
      case 'room_status': {
        const v = o.view(), lead = v.agents.find(x => x.id === v.board?.lead)?.name;
        return { ok: true, text: `You are ${o.me.name}.\n${untrusted('overprint room', { room: v.name, people: v.peers.map(p => p.name), lead: lead ?? null,
          agents: v.agents.map(x => ({ name: x.name, runs: x.cli, owner: x.owner, status: x.status, doing: x.doing })), tasks: v.board?.tasks ?? [],
          chat: v.feed.filter(e => e.kind === 'chat' || e.kind === 'agent').slice(-15).map(e => ({ from: e.from, text: e.text.slice(0, 1000) })) })}` };
      }
      case 'add_tasks': return board({ op: 'add', tasks: a.tasks }, ts => `Added ${ts.map(t => `#${t.n}`).join(', ')}. Free agents are being given their tasks now.`);
      case 'take_task': return board({ op: 'take', task: a.task }, ts => `#${ts[0]?.n} is yours.`);
      case 'assign_task': return board({ op: 'assign', task: a.task, to: a.to === '' ? null : a.to }, ts => `#${ts[0]?.n} was handed over. Do not work on it any more.`);
      case 'finish_task': return board({ op: 'finish', task: a.task, note: a.note }, ts => ts[0]?.status === 'done' ? `#${ts[0].n} is done.` : `#${ts[0]?.n} is finished and goes to review. You are woken if something has to change.`);
      case 'review_task': return board({ op: 'review', task: a.task, verdict: a.verdict, note: a.note }, ts => `Your verdict on #${ts[0]?.n} is in.`);
      case 'send_message': {
        const v = o.view(), text = sanitize(a.text, 7000).trim();
        const names = (Array.isArray(a.to) ? a.to as unknown[] : [a.to]).slice(0, 20).map(x => sanitize(x, 40).replace(/^@/, '').trim()).filter(Boolean);
        if (!text || !names.length) return no('send_message needs `to` (a list of names) and `text`');
        const known = [...v.agents, ...v.peers].map(x => x.name.toLowerCase());
        const lost = names.filter(n => n.toLowerCase() !== 'all' && !known.includes(n.toLowerCase()));
        if (lost.length) return no(`Not in the room: ${lost.join(', ')}. Use room_status to see who is.`);
        o.say(`${names.map(n => `@${agentName(n) || n}`).join(' ')}: ${text}`);
        return { ok: true, text: 'Sent.' };
      }
    }
    return no(`there is no tool called ${sanitize(name, 60)}`);
  };
}

// The same operations as reply lines. Upper case at the start of a line only, so ordinary sentences do not count.
export function lineOps(text: string): BoardOp[] {
  const out: unknown[] = [], added: { title: string }[] = [];
  for (const [, word, rest] of text.matchAll(/^[ \t]*(TASK|TAKE|FINISH|APPROVE|CHANGES):[ \t]*(.+)$/gm)) {
    if (word === 'TASK') { if (!added.length) out.push({ op: 'add', tasks: added }); added.push({ title: rest }); continue; }
    const [, n, note] = /^#?(\d+)\s*(.*)$/.exec(rest) ?? [];
    if (!n) continue;
    out.push(word === 'TAKE' ? { op: 'take', task: n } : word === 'FINISH' ? { op: 'finish', task: n, note } : { op: 'review', task: n, verdict: word === 'APPROVE' ? 'approve' : 'changes', note });
  }
  return out.flatMap(x => { try { return [boardOp(x)]; } catch { return []; } });
}
