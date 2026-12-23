// The invite: which address of this computer friends can reach, and the link that carries it together with the room's id
// and key. Everything that makes or reads such a link does it here.
import { networkInterfaces } from 'node:os';
import { isId } from '../shared.ts';

export type Invite = { hubUrl: string; roomId: string; key: string; link: string };

// Tailscale gives every computer an address in 100.64.0.0/10. Friends who are let in reach it from anywhere.
export const isTailscale = (a: string) => { const [x, y] = a.split('.').map(Number); return x === 100 && y >= 64 && y < 128; };
export const addresses = () => Object.values(networkInterfaces()).flat().filter(i => i?.family === 'IPv4' && !i.internal).map(i => i!.address);
export const onTailscale = (all = addresses()) => all.some(isTailscale);
export const bestAddress = (all = addresses()) => all.find(isTailscale) ?? all[0] ?? '127.0.0.1';
export const wifiAddress = (all = addresses()) => all.find(a => !isTailscale(a)) ?? all[0] ?? '127.0.0.1';

// The key rides in the #fragment, which browsers never send to a server, so opening the link cannot leak it.
export const inviteLink = (base: string, roomId: string, key: string) => `${base}/r/${roomId}#key=${key}`;

// Reads a link from anywhere: pasted by a person, or opened from any website. The link that comes back is rebuilt from its
// checked parts, so nothing a messenger or a website added to it gets through.
export function readInvite(link: unknown): Invite | null {
  if (typeof link !== 'string' || link.length > 4096) return null;
  let u: URL;
  try { u = new URL(link.trim()); } catch { return null; }
  const roomId = /^\/r\/([^/]+)$/.exec(u.pathname)?.[1], key = /^#key=([A-Za-z0-9_-]{1,200})$/.exec(u.hash)?.[1];
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || !isId(roomId) || !key) return null;
  return { hubUrl: u.origin, roomId, key, link: `${u.origin}/r/${roomId}#key=${key}` };
}
// Does joining this room need Tailscale on this computer?
export const needsTailscale = (hubUrl: string) => { try { return isTailscale(new URL(hubUrl).hostname); } catch { return false; } };
