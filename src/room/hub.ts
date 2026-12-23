// Overprint room hub. No accounts: a room is an id plus a secret key carried in the invite link.
// This file is transport only: sockets, the wire handshake, per-IP lockout and debounced saves.
// The room itself (files, merge, feed, presence, @mentions) lives in room.ts. Peers relay; nobody needs GitHub.
import { createServer, type Server } from 'node:http';
import { WebSocketServer } from 'ws';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { newId, newToken, sanitize } from '../shared.ts';
import { accept, deny, hangUp, hangUpWhenSilent, MAX_FRAME, type Channel, type PeerMsg, type Sock } from './wire.ts';
import { Room, MAX_HOPS, type Member, type Out } from './room.ts';

export { merge3, MAX_HOPS, type Ev } from './room.ts';
export const ROOM_HUB_PORT = 7440;
const FAIL_MAX = 10, FAIL_WINDOW = 10 * 60_000;
const STRANGERS_MAX = 50, STRANGER_BYTES = 64 << 10; // before the hello is in: connections per address, and what each may send

// What a friend sees when they open an invite link in a browser. The room key is in the #fragment, which browsers never
// send, so only this script sees it; it passes the whole link to the app the same way.
const INVITE_PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Overprint invite</title>
<style>:root{color-scheme:light dark}body{font:1.0625rem/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto 0;padding:0 1.5rem}h1{font-size:1.5rem;line-height:1.25}
.open{display:inline-block;margin:.5rem 0 1rem;padding:.7rem 1.2rem;border-radius:.5rem;background:CanvasText;color:Canvas;font-weight:600;text-decoration:none}</style>
<h1>A friend invited you to an Overprint room</h1>
<p>Overprint is a desktop app where friends and their AI coding agents work together on the same project folder.</p>
<a class="open" id="open" href="overprint://join">Open in Overprint</a>
<p>No app yet? <a href="https://github.com/yelloworangebananaa/Overprint/releases/latest">Download Overprint</a>, open it once, then come back to this page. You can also copy this page's address and paste it into Overprint under "Join a room".</p>
<script>document.getElementById('open').href = 'overprint://join#' + encodeURIComponent(location.href);</script></html>`;

export async function createRoomHub(o: { dataDir: string; port?: number; host?: string }) {
  const dir = join(o.dataDir, 'rooms');
  mkdirSync(dir, { recursive: true });
  const rooms = new Map<string, Room>();
  for (const f of readdirSync(dir).filter(f => f.endsWith('.json'))) {
    try { const r = new Room(JSON.parse(readFileSync(join(dir, f), 'utf8'))); rooms.set(r.id, r); } catch {}
  }
  let openId: string | null = null; // the one room that people can be in; the others are only stored here
  const replaced = new Map<string, string[]>(); // keys of links that the host replaced since the start
  const timers = new Map<string, NodeJS.Timeout>();
  // ponytail: whole room rewritten as one JSON file (debounced); move to sqlite if rooms get huge.
  // Used when closing: at once, in one go.
  const writeRoom = (r: Room) => {
    const tmp = join(dir, `${r.id}.json.tmp`);
    writeFileSync(tmp, JSON.stringify(r), { mode: 0o600 });
    renameSync(tmp, join(dir, `${r.id}.json`));
  };
  // The same file, written in pieces so that a big room does not hold up everyone's messages. File records are replaced,
  // never changed, so the list taken at the start stays as it was.
  let closing = false;
  async function writeSlowly(r: Room) {
    if (closing) return;
    const { files, ...rest } = r.toJSON(), part = join(dir, `${r.id}.json.part`);
    let text = `${JSON.stringify(rest).slice(0, -1)},"files":{`, first = true;
    const all = Object.entries(files), f = await open(part, 'w', 0o600);
    try {
      for (const [path, rec] of all) {
        text += `${first ? '' : ','}${JSON.stringify(path)}:${JSON.stringify(rec)}`; first = false;
        if (text.length > 1 << 20) { await f.writeFile(text); text = ''; }
        if (closing) break;
      }
      await f.writeFile(text + '}}');
    } finally { await f.close(); }
    if (closing) rmSync(part, { force: true }); else renameSync(part, join(dir, `${r.id}.json`)); // close() wrote a newer one
  }
  const saving = new Map<string, Promise<void>>(); // one at a time per room
  const save = (r: Room) => {
    clearTimeout(timers.get(r.id));
    timers.set(r.id, setTimeout(() => saving.set(r.id, (saving.get(r.id) ?? Promise.resolve()).then(() => writeSlowly(r)).catch(e => console.error('room not saved:', e.message))), 500));
  };
  const link = new WeakMap<Member, { ch: Channel<PeerMsg>; ws: Sock }>();
  const deliver = (r: Room, out: Out[]) => {
    for (const { to, except, m } of out) for (const p of to ? [to] : r.peers.values()) if (p !== except) link.get(p)?.ch.send(m);
    if (out.some(o => o.m.t !== 'live')) save(r); // drafts are not stored, and must not keep putting the save off
  };

  const server: Server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
    res.end(INVITE_PAGE);
  });
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_FRAME });
  wss.on('error', () => {}); // ws repeats the server's errors here; unheard, a taken port would end the app instead of rejecting listen() below
  // Failed hellos per IP; too many in the window and that IP is refused until it expires.
  // ponytail: in-memory map, cleared wholesale if it grows huge.
  const fails = new Map<string, { n: number; at: number }>(), strangers = new Map<string, number>();
  wss.on('connection', async (ws, req) => {
    ws.on('error', () => {});
    hangUpWhenSilent(ws);
    // Behind Tailscale Funnel everyone comes from this computer; it sets the header to the real address.
    const direct = req.socket.remoteAddress ?? '', via = req.headers['x-forwarded-for'], ip = via && /^(::ffff:)?127\.|^::1$/.test(direct) ? String(via).split(',').at(-1)!.trim() : direct;
    const f = fails.get(ip);
    if (f && Date.now() - f.at > FAIL_WINDOW) fails.delete(ip);
    // Until someone has shown that they have the link, they get little room: a hello is small.
    let sent = 0;
    const count = (d: Buffer) => { if ((sent += d.length) > STRANGER_BYTES) ws.terminate(); };
    req.socket.on('data', count);
    if ((fails.get(ip)?.n ?? 0) >= FAIL_MAX) return deny(ws, 'too many wrong links from your address; try again later');
    let room: Room | undefined, me: Member | undefined;
    ws.on('close', () => { if (room && me) deliver(room, room.leave(me)); });
    // Not a refusal, so that the app tries again: a whole class may come from one address at the same moment.
    const n = strangers.get(ip) ?? 0;
    if (n >= STRANGERS_MAX) return hangUp(ws);
    strangers.set(ip, n + 1);
    const a = await accept(ws, id => { const r = rooms.get(id); return r && [r.key, ...replaced.get(id) ?? []]; });
    const left = strangers.get(ip)! - 1;
    if (left) strangers.set(ip, left); else strangers.delete(ip);
    if (a === 'denied') {
      if (fails.size > 10_000) fails.clear();
      const g = fails.get(ip) ?? { n: 0, at: Date.now() };
      g.n++; fails.set(ip, g);
      return deny(ws, 'room not found or wrong link');
    }
    if (!a || ws.readyState !== 1) return;
    const r = room = rooms.get(a.roomId)!;
    // Friends' apps come back by themselves with the link they have, so this is no wrong try.
    if (a.key !== r.key) return deny(ws, 'this invite link was replaced; ask for the new one');
    if (r.id !== openId) return hangUp(ws); // no refusal: their app tries again until the host opens the room again
    req.socket.off('data', count);
    const old = r.peers.get(a.hello.peerId);
    if (old) link.get(old)?.ws.close(); // same computer reconnecting: drop its old socket
    const [p, out] = r.join(a.hello);
    me = p; link.set(p, { ch: a.ch, ws });
    deliver(r, out);
    a.ch.on(m => deliver(r, r.receive(p, m)));
  });
  await new Promise<void>((ok, bad) => { server.once('error', bad); server.listen(o.port ?? ROOM_HUB_PORT, o.host ?? '0.0.0.0', () => ok()); });

  return {
    port: (server.address() as any).port as number,
    createRoom(name: string, maxHops: number | null = MAX_HOPS) {
      const r = new Room({ id: newId(), name: sanitize(name, 60) || 'room', key: newToken(), maxHops });
      rooms.set(r.id, r); save(r); openId = r.id;
      return { id: r.id, key: r.key };
    },
    // Lets people into this room and no other; null: into none. Everyone who is in another one is out.
    openRoom(roomId: string | null) {
      if (roomId !== openId) for (const c of wss.clients) hangUp(c);
      openId = roomId;
    },
    newKey(roomId: string) {
      const r = rooms.get(roomId);
      if (!r) throw new Error('room not found');
      replaced.set(r.id, [r.key, ...replaced.get(r.id) ?? []].slice(0, 20));
      r.key = newToken(); writeRoom(r); save(r); // at once, so that the old link does not work again after a crash
      for (const c of wss.clients) c.terminate();
      return r.key;
    },
    setMaxHops(roomId: string, n: number | null) {
      const r = rooms.get(roomId);
      if (!r) throw new Error('room not found');
      deliver(r, r.setMaxHops(n));
    },
    async close() {
      closing = true;
      for (const c of wss.clients) c.terminate();
      for (const [id, t] of timers) { clearTimeout(t); const r = rooms.get(id); if (r) writeRoom(r); }
      await Promise.all(saving.values());
      wss.close();
      await new Promise(r => server.close(() => r(null)));
    },
  };
}
