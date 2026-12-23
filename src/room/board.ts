// The room's shared task board. Only the hub writes it, so "who owns this" has one answer. Pure: callers pass in who is
// here, then drain() what changed: wakes for agents and notes for the feed. Rules are numbered as in the app design doc.
import { newId, sanitize, safeRelPath, isId } from '../shared.ts';

export type TaskStatus = 'todo' | 'doing' | 'review' | 'done';
export type Who = { id: string; name: string };
// A todo task with an owner is reserved for that agent. Owners can be people too (id = their peer id).
export type Task = { id: string; n: number; title: string; detail: string; paths: string[]; after: number[];
  status: TaskStatus; owner?: Who; reviewer?: Who; by: string; note?: string; rounds: number; needsPerson?: string; at: number };
export type BoardView = { lead: string | null; tasks: Task[] };
export type NewTask = { title: string; detail?: string; paths?: string[]; after?: number[]; to?: string };
export type BoardOp =
  | { op: 'add'; tasks: NewTask[] }
  | { op: 'take'; task: number }
  | { op: 'assign'; task: number; to: string | null }
  | { op: 'finish'; task: number; note?: string }
  | { op: 'review'; task: number; verdict: 'approve' | 'changes'; note: string }
  | { op: 'edit'; task: number; title?: string; detail?: string; paths?: string[]; to?: string | null } // to: people only, hands over in the same step
  | { op: 'reopen' | 'remove'; task: number }
  | { op: 'clear' };
// idle: no turn is running and none is on its way. stopped: its owner pressed stop, so only a person gives it work.
export type Mate = Who & { cli?: string; person?: boolean; idle?: boolean; stopped?: boolean };
export type Actor = Who & { person: boolean };
export type Wake = { agentId: string; text: string; as?: 'summary' };

export const MAX_OPEN = 40, MAX_ROUNDS = 3, MAX_HANDOFFS = 3;
const KEEP_DONE = 100, MAX_DROPS = 2;

// ---------------- validation ----------------
const text = (v: unknown, max: number) => sanitize(v, max).trim();
const line = (v: unknown, max: number) => text(String(v ?? '').replace(/\s+/g, ' '), max);
const int = (v: unknown) => { const n = Number(typeof v === 'string' ? v.replace(/^#/, '') : v); if (v === null || v === '' || !Number.isInteger(n)) throw new Error('a task number is missing or is not a number'); return n; };
const list = (v: unknown): unknown[] => v === undefined || v === null ? [] : Array.isArray(v) ? v : [v];
function path(v: unknown) {
  const p = typeof v === 'string' ? safeRelPath(v.trim().replace(/(^|\/)\*{1,2}$/, '') || '.') : null;
  if (p === null) throw new Error('paths must be relative to the project folder, like src/app.ts');
  return sanitize(p || '.', 300); // '.' is the whole folder
}
const paths = (v: unknown) => [...new Set(list(v).slice(0, 30).map(path))];
function newTask(t: any): NewTask {
  const title = line(t?.title, 200);
  if (!title) throw new Error('every task needs a title');
  return { title, detail: text(t.detail, 4000), paths: paths(t.paths), after: list(t.after).slice(0, MAX_OPEN).map(int), ...(t.to ? { to: line(t.to, 64) } : {}) };
}
// A clean operation, or an error that tells the agent (or person) what to fix.
export function boardOp(m: any): BoardOp {
  switch (m?.op) {
    case 'add': {
      const ts = list(m.tasks);
      if (!ts.length || ts.length > MAX_OPEN) throw new Error(`add between 1 and ${MAX_OPEN} tasks`);
      return { op: 'add', tasks: ts.map(newTask) };
    }
    case 'take': case 'reopen': case 'remove': return { op: m.op, task: int(m.task) };
    case 'assign':
      if (m.to !== null && (typeof m.to !== 'string' || !text(m.to, 64))) throw new Error('say who gets the task, or null for anyone');
      return { op: 'assign', task: int(m.task), to: m.to === null ? null : text(m.to, 64) };
    case 'finish': return { op: 'finish', task: int(m.task), note: text(m.note, 2000) };
    case 'review':
      if (m.verdict !== 'approve' && m.verdict !== 'changes') throw new Error('the verdict is approve or changes');
      return { op: 'review', task: int(m.task), verdict: m.verdict, note: text(m.note, 2000) };
    case 'edit': {
      const title = m.title === undefined ? undefined : line(m.title, 200);
      if (title === '') throw new Error('every task needs a title');
      return { op: 'edit', task: int(m.task), ...(m.to === undefined ? {} : { to: m.to === null ? null : text(m.to, 64) }), ...(title ? { title } : {}), ...(m.detail === undefined ? {} : { detail: text(m.detail, 4000) }), ...(m.paths === undefined ? {} : { paths: paths(m.paths) }) };
    }
    case 'clear': return { op: 'clear' };
  }
  throw new Error('unknown board action');
}
const who = (v: any): Who | undefined => isId(v?.id) ? { id: v.id, name: line(v.name, 32) } : undefined;
// A task from a saved room or from the hub; null when it is not one.
export function cleanTask(t: any): Task | null {
  try {
    if (!isId(t?.id) || !Number.isInteger(t.n) || t.n < 1 || !['todo', 'doing', 'review', 'done'].includes(t.status)) return null;
    const { title, detail, paths: ps, after } = newTask(t), owner = who(t.owner), reviewer = who(t.reviewer);
    return { id: t.id, n: t.n, title, detail: detail!, paths: ps!, after: after!, status: t.status, ...(owner ? { owner } : {}), ...(reviewer ? { reviewer } : {}), by: line(t.by, 32),
      ...(t.note ? { note: text(t.note, 2000) } : {}), rounds: Number(t.rounds) || 0, ...(t.needsPerson ? { needsPerson: line(t.needsPerson, 300) } : {}), at: Number(t.at) || 0 };
  } catch { return null; }
}
export const cleanTasks = (v: unknown): Task[] => (Array.isArray(v) ? v : []).slice(0, MAX_OPEN + KEEP_DONE).map(cleanTask).filter(t => t !== null);

// Same path, or one inside the other. Case-folded, because macOS and Windows folders are.
const inside = (a: string, b: string) => a === '.' || a === b || b.startsWith(a + '/');
const clash = (xs: string[], ys: string[]) => xs.find(x => ys.some(y => { const a = x.toLowerCase(), b = y.toLowerCase(); return inside(a, b) || inside(b, a); }));

export class Board {
  lead: string | null; tasks: Task[];
  private next: number;
  private job: boolean; // work was added since the last summary (rule 9)
  private mates: Mate[] = [];
  private changed = false; private wakes: Wake[] = []; private notes: string[] = [];
  // Loop bounds. In memory: a restart frees every running task anyway.
  private nudged = new Set<number>(); // tasks whose owner or reviewer already had its one reminder
  private handoffs = new Map<number, number>(); // times agents passed a running task on
  private drops = new Map<string, number>(); // tasks an agent failed to finish in a row
  private added = 0; // tasks agents added since a person last spoke

  constructor(saved?: any) {
    this.tasks = cleanTasks(saved?.tasks);
    this.lead = isId(saved?.lead) ? saved.lead : null;
    this.next = Math.max(Number(saved?.next) || 1, 1, ...this.tasks.map(t => t.n + 1));
    this.job = !!saved?.job;
  }
  toJSON() { return { lead: this.lead, tasks: this.tasks, next: this.next, job: this.job }; }
  view(): BoardView { return { lead: this.lead, tasks: this.tasks.map(t => ({ ...t })) }; }
  drain() {
    const d = { changed: this.changed, wakes: this.wakes, notes: this.notes };
    this.changed = false; this.wakes = []; this.notes = [];
    return d;
  }

  leader(mates = this.mates) { const a = mates.filter(m => !m.person); return a.find(m => m.id === this.lead) ?? a[0]; }
  setLead(id: string | null, mates: Mate[]) {
    if (id !== null && !mates.some(m => m.id === id && !m.person)) throw new Error('the lead must be an agent in the room');
    this.lead = id; this.changed = true;
  }
  // A person spoke, so agents may add work again; `to`: agents they spoke to get a fresh start.
  person(to: string[] = []) { this.added = 0; for (const id of to) this.drops.delete(id); }

  // Who is here, or what they are doing, changed.
  sync(mates: Mate[]) { this.mates = mates.map(m => ({ ...m })); this.settle(); }

  // Runs one operation, all or nothing. Throws with the reason when it is refused; returns the tasks it touched.
  apply(op: BoardOp, by: Actor, mates: Mate[]): Task[] {
    this.mates = mates.map(m => ({ ...m }));
    const out = this.run(op, by);
    this.changed = true;
    this.settle();
    return out.map(t => ({ ...t }));
  }

  private run(op: BoardOp, by: Actor): Task[] {
    if (!by.person && (op.op === 'remove' || op.op === 'clear' || op.op === 'reopen')) throw new Error(`only a person can ${op.op} tasks`);
    if (op.op === 'add') return this.add(op.tasks, by);
    if (op.op === 'clear') { this.keep(t => t.status !== 'done'); return []; }
    const t = this.tasks.find(x => x.n === op.task), mine = t?.owner?.id === by.id;
    if (!t) throw new Error(`there is no task #${op.task}`);
    const taken = () => new Error(`#${t.n} belongs to ${t.owner?.name ?? 'nobody yet'}`);
    switch (op.op) {
      case 'take': {
        if (t.status === 'review' || t.status === 'done') throw new Error(`#${t.n} is already ${t.status === 'done' ? 'done' : 'in review'}`);
        if (t.status === 'doing' && mine) return [t];
        if (!by.person) {
          const has = this.tasks.find(x => x.status === 'doing' && x.owner?.id === by.id);
          if (has) throw new Error(`finish #${has.n} first`);
          if (t.owner && !mine && (t.status === 'doing' || this.here(t.owner.id))) throw taken();
          if (t.needsPerson) throw new Error(`#${t.n} needs a person first: ${t.needsPerson}`);
        }
        const why = this.blocked(t, by.id);
        if (why) throw new Error(why);
        this.start(t, by);
        return [t];
      }
      case 'assign': {
        const to = op.to === null ? undefined : this.find(op.to);
        if (t.status === 'done') throw new Error(`#${t.n} is done; reopen it first`);
        if (t.status === 'review') { // pick another reviewer
          if (!by.person) throw new Error(`#${t.n} is in review`);
          if (to && to.id === t.owner?.id) throw new Error('someone else has to review it');
          t.reviewer = t.needsPerson = undefined;
          if (to) this.ask(t, to);
          return [t];
        }
        if (t.status === 'doing' && to && to.id === t.owner?.id) return [t];
        if (!by.person) {
          if (t.status === 'doing' && !mine) throw taken();
          if (t.needsPerson) throw new Error(`#${t.n} needs a person first: ${t.needsPerson}`);
          // Rules 6, 7 and 10 do not bound agents passing one task around, so this does.
          if (t.status === 'doing') {
            const n = (this.handoffs.get(t.n) ?? 0) + 1;
            this.handoffs.set(t.n, n);
            if (n >= MAX_HANDOFFS) { this.free(t, `passed on ${n} times without being finished`); return [t]; }
          }
        } else {
          t.needsPerson = undefined; this.handoffs.delete(t.n);
          if (to) this.restart(to);
        }
        t.status = 'todo'; t.owner = to && { id: to.id, name: to.name }; t.at = Date.now();
        return [t];
      }
      case 'finish': {
        if (t.status === 'review' || t.status === 'done') throw new Error(`#${t.n} is already ${t.status === 'done' ? 'done' : 'in review'}`);
        if (!by.person && !(t.status === 'doing' && mine)) throw taken();
        this.drops.delete(by.id);
        t.note = op.note || undefined; t.needsPerson = undefined; t.reviewer = undefined; t.at = Date.now();
        t.status = this.mates.some(m => !m.person && m.id !== t.owner?.id) ? 'review' : 'done'; // rule 5; settle() picks the reviewer
        this.notes.push(`${by.name} finished #${t.n} ${t.title}`);
        return [t];
      }
      case 'review': {
        if (t.status !== 'review') throw new Error(`#${t.n} is not in review`);
        if (!by.person && t.reviewer?.id !== by.id) throw new Error(`you are not the reviewer of #${t.n}`);
        if (op.verdict === 'changes' && !op.note.trim()) throw new Error('say what has to change');
        this.drops.delete(by.id);
        t.reviewer = undefined; t.needsPerson = undefined; t.at = Date.now();
        if (op.note) t.note = op.note;
        if (op.verdict === 'approve') { t.status = 'done'; t.reviewer = { id: by.id, name: by.name }; /* who checked it */ this.notes.push(`${by.name} approved #${t.n} ${t.title}`); return [t]; }
        t.rounds = by.person ? 0 : t.rounds + 1; // rule 6
        if (t.rounds >= MAX_ROUNDS) this.stuck(t, `${by.name} still wants changes after ${MAX_ROUNDS} rounds`);
        else {
          this.notes.push(`${by.name} asked for changes on #${t.n} ${t.title}`);
          t.status = 'todo'; // reserved for its owner: starts now if they are free, else when they are
          if (t.owner && this.mates.some(m => m.person && m.id === t.owner!.id) && !this.blocked(t, t.owner.id)) this.start(t, t.owner);
        }
        return [t];
      }
      case 'edit': {
        if (t.status === 'done') throw new Error(`#${t.n} is done; reopen it first`);
        const to = op.to ? this.find(op.to) : undefined;
        if (op.to !== undefined && (!by.person || t.status !== 'todo')) throw new Error(`#${t.n} cannot be handed over this way`);
        const other = op.paths && t.status === 'doing' && this.blocked({ ...t, paths: op.paths }, t.owner!.id);
        if (other) throw new Error(other);
        Object.assign(t, op.title && { title: op.title }, op.detail !== undefined && { detail: op.detail }, op.paths && { paths: op.paths }, { at: Date.now() });
        if (by.person && t.needsPerson && t.status === 'todo') this.retry(t);
        if (op.to !== undefined) { t.owner = to && { id: to.id, name: to.name }; if (to) this.restart(to); }
        return [t];
      }
      case 'reopen':
        if (t.status === 'doing') throw new Error(`${t.owner!.name} is working on #${t.n}`);
        if (by.person) this.retry(t);
        Object.assign(t, { status: 'todo', owner: undefined, reviewer: undefined, needsPerson: undefined, rounds: 0, at: Date.now() });
        this.job = true;
        return [t];
      case 'remove': this.keep(x => x !== t); return [t];
    }
  }

  private add(ts: NewTask[], by: Actor): Task[] {
    if (this.tasks.filter(t => t.status !== 'done').length + ts.length > MAX_OPEN) throw new Error(`the board holds at most ${MAX_OPEN} open tasks`);
    if (!by.person && this.added + ts.length > MAX_OPEN) throw new Error('agents added a lot of tasks already; ask a person in the room whether to go on');
    const made = ts.map((x, i): Task => {
      const after = (x.after ?? []).map(a => a < 0 ? (-a <= i ? this.next - a - 1 : 0) : a);
      if (after.some(a => a < this.next ? !this.tasks.some(t => t.n === a) : a >= this.next + i)) throw new Error(`"after" of "${x.title}" must name a task on the board, or an earlier one in this call (-1 is the first)`);
      const to = x.to ? this.find(x.to) : undefined;
      return { id: newId(), n: this.next + i, title: x.title, detail: x.detail ?? '', paths: x.paths ?? [], after: [...new Set(after)], status: 'todo',
        ...(to ? { owner: { id: to.id, name: to.name } } : {}), by: by.name, rounds: 0, at: Date.now() };
    });
    this.next += made.length; this.job = true;
    if (!by.person) this.added += made.length;
    this.tasks.push(...made);
    this.notes.push(`${by.name} added ${made.length === 1 ? `#${made[0].n} ${made[0].title}` : `${made.length} tasks`}`);
    return made;
  }

  // ---------------- helpers ----------------
  private here(id: string) { return this.mates.some(m => m.id === id); }
  private find(s: string) { // agent or person, by id or @name; agents first
    const n = s.replace(/^@/, '').toLowerCase(), all = [...this.mates].sort((a, b) => Number(!!a.person) - Number(!!b.person));
    const m = all.find(x => x.id === s) ?? all.find(x => x.name.toLowerCase() === n);
    if (!m) throw new Error(`there is nobody called ${s.replace(/^@/, '')} in the room`);
    return m;
  }
  private keep(f: (t: Task) => boolean) {
    this.tasks = this.tasks.filter(f);
    const left = new Set(this.tasks.map(t => t.n));
    for (const t of this.tasks) t.after = t.after.filter(n => left.has(n));
  }
  // Why this task cannot start for this owner right now (rules 2 and 3).
  private blocked(t: Task, owner: string): string | undefined {
    const wait = t.after.filter(n => this.tasks.some(x => x.n === n && x.status !== 'done'));
    if (wait.length) return `#${t.n} waits for ${wait.map(n => `#${n}`).join(', ')}`;
    for (const x of this.tasks) {
      const p = x !== t && x.n !== t.n && x.status === 'doing' && x.owner?.id !== owner && clash(x.paths, t.paths);
      if (p) return `#${t.n} has to wait: ${x.owner?.name} is changing ${p} for #${x.n}`;
    }
  }
  private start(t: Task, w: Who) {
    Object.assign(t, { status: 'doing', owner: { id: w.id, name: w.name }, reviewer: undefined, needsPerson: undefined, at: Date.now() });
    this.nudged.delete(t.n); this.changed = true;
    this.notes.push(`${w.name} started #${t.n} ${t.title}`);
  }
  private ask(t: Task, m: Mate) {
    t.reviewer = { id: m.id, name: m.name };
    this.nudged.delete(t.n); this.changed = true;
    if (!m.person) this.wake(m, `Please review #${t.n} "${t.title}"${t.owner ? ` by ${t.owner.name}` : ''}.`);
  }
  private wake(m: Mate, text: string, as?: Wake['as']) { m.idle = false; this.wakes.push({ agentId: m.id, text, ...(as ? { as } : {}) }); }
  private stuck(t: Task, why: string) { t.needsPerson = why; t.at = Date.now(); this.changed = true; this.notes.push(`#${t.n} ${t.title} needs a person: ${why}.`); }
  // A person gave this agent work, so it gets a fresh start.
  private restart(m: Mate) { this.drops.delete(m.id); if (m.stopped) { m.stopped = false; m.idle = true; } }
  // A person said to try again: earlier failures no longer count, or a lone agent would never get the task back.
  private retry(t: Task) { t.needsPerson = undefined; this.handoffs.delete(t.n); this.drops.clear(); }
  private free(t: Task, why?: string) { t.status = 'todo'; t.owner = undefined; t.at = Date.now(); this.changed = true; if (why) this.stuck(t, why); }

  // Brings the board in line with who is here and idle. Level-triggered, so it can run after every change.
  private settle() {
    const agents = this.mates.filter(m => !m.person);
    // Rule 8: whoever left gives back their work.
    for (const t of this.tasks) {
      if (t.status === 'doing' && !this.here(t.owner!.id)) { this.notes.push(`${t.owner!.name} left, so #${t.n} ${t.title} is free again`); this.free(t); }
      if (t.status === 'review' && t.reviewer && !this.here(t.reviewer.id)) { t.reviewer = undefined; this.changed = true; }
    }
    // Rule 7: the turn is over but the task or review is not. One reminder, then a person decides.
    for (const m of agents) {
      if (!m.idle && !m.stopped) continue;
      for (const t of this.tasks.filter(t => (t.status === 'doing' && t.owner?.id === m.id) || (t.status === 'review' && t.reviewer?.id === m.id))) {
        const review = t.status === 'review';
        if (m.stopped) { if (review) { t.reviewer = undefined; this.changed = true; } else this.free(t, `${m.name} was stopped`); continue; }
        if (!this.nudged.has(t.n)) {
          this.nudged.add(t.n);
          this.wakes.push({ agentId: m.id, text: review ? `Your turn ended but #${t.n} "${t.title}" still has no verdict from you. Review it now.`
            : `Your turn ended but #${t.n} "${t.title}" is still yours and not finished. Finish it now, or tell the people here what is in the way.` });
          continue;
        }
        this.drops.set(m.id, (this.drops.get(m.id) ?? 0) + 1);
        const why = `${m.name} stopped twice without ${review ? 'a verdict' : 'finishing it'}`;
        if (review) { t.reviewer = undefined; this.stuck(t, why); } else this.free(t, why);
      }
      if (this.wakes.some(w => w.agentId === m.id)) m.idle = false;
    }
    const ok = (m: Mate) => !m.stopped && (this.drops.get(m.id) ?? 0) < MAX_DROPS;
    const reviews = (m: Mate) => this.tasks.filter(t => t.status === 'review' && t.reviewer?.id === m.id).length;
    // Rules 5 and 8: every review gets a reviewer. With nobody left to ask it waits for a person or the next agent.
    for (const t of this.tasks) {
      if (t.status !== 'review' || t.reviewer || t.needsPerson) continue;
      const cli = agents.find(m => m.id === t.owner?.id)?.cli, score = (m: Mate) => (m.idle ? 100 : 0) + (cli && m.cli !== cli ? 50 : 0) - reviews(m);
      const pick = agents.filter(m => m.id !== t.owner?.id && ok(m)).sort((a, b) => score(b) - score(a))[0];
      if (pick) this.ask(t, pick);
    }
    // Rule 4: idle agents get work, their own reserved tasks first.
    for (const m of agents) {
      if (!m.idle || m.stopped) continue;
      const open = this.tasks.filter(t => t.status === 'todo' && !t.needsPerson && !this.blocked(t, m.id));
      const t = open.find(t => t.owner?.id === m.id) ?? (ok(m) ? open.find(t => !t.owner || !this.here(t.owner.id)) : undefined);
      if (!t) continue;
      const again = t.rounds > 0 && t.owner?.id === m.id;
      this.start(t, m);
      this.wake(m, again ? `Changes were requested on your task #${t.n} "${t.title}".` : `#${t.n} "${t.title}" is yours now. Do it, then finish it.`);
    }
    // Rule 9: everything is done, so the lead sums up, once.
    if (!this.tasks.length) this.job = false;
    else if (this.job && this.tasks.every(t => t.status === 'done')) {
      this.job = false; this.changed = true;
      const l = this.leader();
      if (l) this.wake(l, 'Every task on the board is done. Sum up the result for the people in the room.', 'summary');
    }
    const done = this.tasks.filter(t => t.status === 'done');
    if (done.length > KEEP_DONE) { const old = new Set(done.sort((a, b) => a.at - b.at).slice(0, done.length - KEEP_DONE)); this.keep(t => !old.has(t)); }
  }
}
