// The way in for friends on other networks. Tailscale Funnel gives this computer a web address that leads to the room's
// port and nowhere else, so a friend needs only the link: no Tailscale, no account. It is open while a hosted room is open.
import { Resolver, lookup } from 'node:dns/promises';
import { get } from 'node:https';
import { homedir } from 'node:os';
import { sanitize } from '../shared.ts';
import { WIN, spawnChild } from '../claude.ts';

export type Door = { url: string; closed: Promise<void>; close(): void };
type Result = { ok: boolean; error?: string; door?: Door };
const OPEN_MS = 10 * 60_000, TRY_MS = 3000;

// Runs in the foreground, so the address stops working when Overprint quits. If Overprint crashes its end of stdin closes,
// and the shell then stops Funnel. ponytail: Windows has no such guard; after a crash the address leads to a closed port.
const command = (cli: string, port: number) => WIN ? [cli, 'funnel', '--yes', String(port)]
  : ['sh', '-c', 'exec 3<&0; "$0" funnel --yes "$1" & p=$!; (read _ <&3; kill $p) >/dev/null 2>&1 & wait $p', cli, String(port)];

// Asks for the page the way a friend's computer does: public DNS, then the public address. The first time, the name and
// its certificate are still being made.
async function answers(url: string): Promise<boolean> {
  const { hostname, port } = new URL(url), dns = new Resolver({ timeout: 2000, tries: 1 });
  dns.setServers(['1.1.1.1', '8.8.8.8']);
  const host = await dns.resolve4(hostname).then(a => a[0], async e => ['ENOTFOUND', 'ENODATA'].includes(e.code) ? undefined : (await lookup(hostname, 4)).address).catch(() => undefined); // some networks only allow their own DNS
  if (!host) return false;
  return new Promise(ok => {
    const r = get({ host, port: port || 443, servername: hostname, headers: { host: hostname }, timeout: 15_000, agent: false }, s => { s.resume(); ok(s.statusCode === 200); });
    r.on('timeout', () => r.destroy()); r.on('error', () => ok(false));
  });
}

// onLine also gets the page where the owner of the Tailscale account allows Funnel, which is needed once.
export function openDoor(cli: string, port: number, onLine: (l: string) => void, o = { command, answers, tryMs: TRY_MS }): { done: Promise<Result>; stop(): void } {
  let text = '', stopped = false, settle!: (r: Result) => void, trying = false;
  const done = new Promise<Result>(r => { settle = r; });
  const child = spawnChild(o.command(cli, port), { cwd: homedir(), env: { ...process.env, TAILSCALE_BE_CLI: '1' } }, { out: read, err: read, error: e => settle({ ok: false, error: e.message }), close() {} });
  const close = () => { stopped = true; clearTimeout(late); void child.kill(); };
  const late = setTimeout(() => { settle({ ok: false, error: trying ? 'the new web address does not answer yet; try again in a few minutes' : 'Tailscale did not open the room in time' }); close(); }, OPEN_MS);
  child.exited.then(() => { clearTimeout(late); settle({ ok: false, error: stopped ? 'cancelled' : sanitize(text.trim().split('\n').at(-1) || 'Tailscale could not open the room', 500) }); stopped = true; });
  function read(s: string) {
    text = (text + s).slice(-4000);
    const url = /https:\/\/[\w-]+(?:\.[\w-]+)*\.ts\.net(?::\d+)?(?=[/\s])/.exec(text)?.[0], page = /https:\/\/login\.tailscale\.com\/\S+(?=\s)/.exec(text)?.[0];
    if (url && !trying) void wait(url); else if (page && !url) onLine(page);
  }
  async function wait(url: string) {
    trying = true;
    onLine('Checking that friends can reach it. The first time, this can take a few minutes');
    while (!stopped && !await o.answers(url)) await new Promise(r => setTimeout(r, o.tryMs));
    if (stopped) return;
    clearTimeout(late); settle({ ok: true, door: { url, closed: child.exited, close } });
  }
  return { done, stop: close };
}
