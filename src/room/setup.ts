// Setting up this computer: what is missing, in which order it is installed, and how far that is. Runs here and not in
// the page, so closing or reloading the page loses nothing. One step at a time, except that the room's web address waits
// for nobody and holds up nobody; pages show jobs() and send clicks back.
import { sanitize } from '../shared.ts';
import type { CliStatus, Setup } from './clis.ts';
import type { Needs } from './needs.ts';

export type Job = { id: string; title: string; state: 'waiting' | 'busy' | 'done' | 'failed'; line: string; page?: string; raw?: string }; // page: a login to open. raw: the program's own words
type Step = { id: string; title: string; busy: string; after?: string }; // after: a step that has to work first
export type Clis = Pick<typeof import('./clis.ts'), 'cliStatus' | 'runSetup' | 'fixPath'>;
export type NeedsPart = Pick<typeof import('./needs.ts'), 'needs' | 'runNeed'>;

// The missing steps for what a person wants: agent CLIs by name, 'local' (a free model here), 'tailscale', or 'friends'
// (a web address for the open room).
export function plan(want: string[], clis: CliStatus[], n: Needs | null): Step[] {
  const out: Step[] = [];
  for (const c of clis) if (want.includes(c.cli) && !c.ready) {
    if (!c.installed) out.push({ id: `${c.cli}:install`, title: `Install ${c.label}`, busy: 'Downloading' });
    if (c.canLogin) out.push({ id: `${c.cli}:login`, title: `Log in to ${c.label}`, busy: 'Finish in your browser', after: `${c.cli}:install` });
  }
  if (n && want.includes('tailscale') && !n.tailscale.connected) out.push({ id: 'tailscale', title: n.tailscale.installed ? 'Connect to Tailscale' : 'Install Tailscale', busy: 'Opening Tailscale' });
  if (want.includes('friends')) out.push({ id: 'door', title: 'Open your room to friends', busy: 'Asking Tailscale for a web address' });
  if (n && want.includes('local') && !n.model.ready) {
    if (!n.ollama.running) out.push({ id: 'ollama', title: n.ollama.installed ? 'Start Ollama' : 'Install Ollama', busy: 'Starting' });
    out.push({ id: 'model', title: `Download ${n.model.from}`, busy: 'Asking for the model', after: 'ollama' });
  }
  return out;
}

// What a program printed, as a problem and what to do about it.
const PLAIN: [RegExp, string][] = [
  [/resolve host|ENOTFOUND|EAI_AGAIN|unreachable|fetch failed|offline/i, 'No internet connection. Connect, then try again.'],
  [/ENOSPC|no space left/i, 'This computer has no space left. Free some, then try again.'],
  [/EACCES|EPERM|permission denied/i, 'This computer did not allow the installation. Ask the person who manages it.'],
];
const active = (j: Job) => j.state === 'waiting' || j.state === 'busy';

// changed: the list is different. done: a step worked, or was not needed ('model' when the model is already here).
export function createSetup(o: { clis(): Promise<Clis>; needs(): Promise<NeedsPart>; door?(onLine: (l: string) => void): Setup; changed(jobs: Job[]): void; done(id: string): unknown }) {
  let jobs: (Job & Step)[] = [], over = false;
  const running = new Map<Job, { stop(): void; stopped: boolean }>(), working = new Set<boolean>();
  const going = (j: Job) => active(j) && !running.get(j)?.stopped;
  const view = (): Job[] => jobs.map(({ id, title, state, line, page, raw }) => ({ id, title, state, line, ...(page ? { page } : {}), ...(raw ? { raw } : {}) }));
  const show = () => o.changed(view());

  async function step(j: Job & Step) {
    j.state = 'busy'; j.line = j.busy; j.page = j.raw = undefined;
    let stop = () => {};
    const mine = { stopped: false, stop() { mine.stopped = true; stop(); } };
    running.set(j, mine);
    show();
    const [cli, what] = j.id.split(':');
    const onLine = (l: string) => { j.line = sanitize(l, 2000); if (what !== 'install') j.page = /https:\/\/[^\s"'<>]+/.exec(l)?.[0] ?? (cli === 'door' ? undefined : j.page); show(); }; // the door goes on by itself once it is allowed
    let error: string | undefined;
    try {
      const clis = await o.clis();
      if (what === 'login' && (await clis.cliStatus()).some(c => c.cli === cli && c.ready)) { j.state = 'done'; j.line = ''; running.delete(j); return; } // still logged in from before
      const run = cli === 'door' ? o.door!(onLine) : what ? clis.runSetup(cli, what as 'install' | 'login', onLine) : (await o.needs()).runNeed(cli, onLine);
      stop = run.stop;
      if (mine.stopped) stop();
      const r = await run.done;
      if (r.ok) { await clis.fixPath(); await o.done(j.id); } // a new program may sit in a folder that was not on PATH before
      else error = r.error || 'That did not finish';
    } catch (e: any) { error = e.message; }
    running.delete(j);
    j.page = undefined;
    if (error === undefined) { j.state = 'done'; j.line = ''; return; }
    const plain = !mine.stopped && PLAIN.find(([re]) => re.test(error))?.[1];
    j.state = 'failed'; j.line = mine.stopped ? 'Skipped' : plain || error;
    if (plain) j.raw = error;
  }
  async function work(door: boolean) {
    if (working.has(door)) return;
    working.add(door);
    for (let j; !over && (j = jobs.find(x => x.state === 'waiting' && (x.id === 'door') === door)); show()) {
      const before = jobs.find(x => x.id === j.after && x.state === 'failed');
      if (before) { j.state = 'failed'; j.line = `${before.title} first`; } else await step(j);
    }
    working.delete(door);
  }
  const start = () => { show(); void work(true); void work(false); };
  return {
    jobs: view,
    // Adds what is missing for `want` to the list and starts. A finished list makes room for the new one.
    async want(want: string[]) {
      const [clis, needs] = await Promise.all([want.some(w => !['local', 'tailscale', 'friends'].includes(w)) ? o.clis().then(m => m.cliStatus()) : [], want.includes('local') || want.includes('tailscale') ? o.needs().then(m => m.needs()) : null]);
      if (over) return [];
      if (want.includes('local') && needs?.model.ready) await o.done('model');
      const add = plan(want, clis, needs).filter(s => !jobs.some(j => j.id === s.id && going(j))); // one that is being stopped does not count
      if (!jobs.some(active)) jobs = [];
      // A step that failed earlier but is not needed any more must not hold back the one after it.
      jobs = [...jobs.filter(j => !add.some(s => s.id === j.id || (s.after === j.id && !active(j)))), ...add.map(s => ({ ...s, state: 'waiting' as const, line: '' }))];
      start();
      return view().filter(active);
    },
    retry(id: string) {
      for (const j of jobs) if (j.state === 'failed' && (j.id === id || j.after === id)) { j.state = 'waiting'; j.line = ''; j.raw = undefined; }
      start();
    },
    skip(id: string) {
      const j = jobs.find(x => x.id === id);
      if (j?.state === 'waiting') { j.state = 'failed'; j.line = 'Skipped'; show(); } else if (j) running.get(j)?.stop();
    },
    close() { over = true; for (const r of running.values()) r.stop(); },
  };
}
