// The way in for friends on other networks: a public https address that leads to the room's port and nowhere else, so a
// friend needs only the link. The program in door/ makes it, with a Tailscale of its own: this computer's Tailscale, if it
// has one, is neither needed nor changed. The address is there while a hosted room is open.
import { Resolver, lookup, resolve4, resolveNs } from 'node:dns/promises';
import { existsSync } from 'node:fs';
import { get } from 'node:https';
import { homedir } from 'node:os';
import { sanitize } from '../shared.ts';
import { spawnChild } from '../claude.ts';

export type Door = { url: string; closed: Promise<void>; close(): void };
type Result = { ok: boolean; error?: string; door?: Door };
const ANSWER_MS = 15 * 60_000, TRY_MS = 3000;

// Asks for the page the way a friend's computer does, at the public address. The first time, the name and its certificate
// are still being made. The name is looked up where it is kept: a public DNS server that is asked too early remembers
// "no such name" for minutes, and then tells friends the same.
let keepers: Promise<string[]> | undefined;
const ownServers = () => keepers ??= resolveNs('ts.net').then(ns => Promise.all(ns.map(n => resolve4(n)))).then(a => { if (!a.flat().length) throw new Error('nobody keeps ts.net'); return a.flat(); });
async function answers(url: string): Promise<boolean> {
  const { hostname } = new URL(url), dns = new Resolver({ timeout: 2000, tries: 1 });
  const host = await ownServers().then(ips => {
    dns.setServers(ips);
    return dns.resolve4(hostname).catch(e => { if (['ENOTFOUND', 'ENODATA'].includes(e.code)) return []; throw e; }); // not there yet
  }).then(a => a[0], async () => {
    keepers = undefined;
    return (await lookup(hostname, 4)).address; // some networks only allow their own DNS, or do not know who keeps a name
  }).catch(() => undefined);
  if (!host) return false;
  return new Promise(ok => {
    const r = get({ host, port: 443, servername: hostname, headers: { host: hostname }, timeout: 15_000, agent: false }, s => { s.resume(); ok(s.statusCode === 200); });
    r.on('timeout', () => r.destroy()); r.on('error', () => ok(false));
  });
}

// program: the command, to which the port is added. It ends when its input closes, so also when Overprint crashes.
// onLine also gets the pages where the person logs in to Tailscale and allows Funnel, which is needed once.
export function openDoor(program: string[], port: number, onLine: (l: string) => void, o = { answers, tryMs: TRY_MS, answerMs: ANSWER_MS }): { done: Promise<Result>; closed: Promise<void>; stop(): void } {
  if (!existsSync(program[0])) return { done: Promise.resolve({ ok: false, error: 'this copy of Overprint was built without the part that does this. Download the app, or run "npm run door"' }), closed: Promise.resolve(), stop() {} };
  let rest = '', problem = '', stopped = false, found = false, late: NodeJS.Timeout | undefined, settle!: (r: Result) => void;
  const done = new Promise<Result>(r => { settle = r; });
  const child = spawnChild([...program, String(port)], { cwd: homedir(), env: process.env }, { out: read, err: s => { problem = (problem + s).slice(-2000); }, error: e => settle({ ok: false, error: e.message }), close() {} });
  const close = () => { stopped = true; clearTimeout(late); child.end(); setTimeout(() => void child.kill(), 3000).unref(); }; // it says goodbye to everyone and ends by itself
  child.exited.then(() => { clearTimeout(late); settle({ ok: false, error: stopped ? 'cancelled' : sanitize(problem.trim().split('\n').at(-1) || 'Tailscale could not open the room', 500) }); stopped = true; });
  function read(s: string) {
    const all = (rest + s).split(/\r?\n/);
    rest = all.pop()!;
    for (const l of all) {
      const page = /^page (https:\/\/\S+)$/.exec(l)?.[1], url = /^url (https:\/\/[\w.-]+)$/.exec(l)?.[1];
      if (page) onLine(page);
      if (url && !found) void wait(url);
    }
  }
  async function wait(url: string) {
    found = true;
    // Only now: a login page belongs to this run of the program, so while a person may still use it, the program has to live.
    late = setTimeout(() => { settle({ ok: false, error: 'the new web address does not answer yet; try again in a few minutes' }); close(); }, o.answerMs);
    onLine('Checking that friends can reach it. The first time, this can take a few minutes');
    while (!stopped && !await o.answers(url)) await new Promise(r => setTimeout(r, o.tryMs));
    if (stopped) return;
    clearTimeout(late); settle({ ok: true, door: { url, closed: child.exited, close } });
  }
  return { done, closed: child.exited, stop: close };
}
