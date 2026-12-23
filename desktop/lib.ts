// The parts of the desktop app that need no Electron, so plain `node --test` can check them.
import { cpSync, existsSync, renameSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { isId } from '../src/shared.ts';

// overprint://join#<encoded invite> -> a clean http(s) invite, or null. Any website can open an overprint:// link, so
// only the exact invite shape gets through, and it is rebuilt from its checked parts.
export function inviteFrom(link: unknown): string | null {
  if (typeof link !== 'string' || link.length > 4096) return null;
  const m = /^overprint:\/\/join\/?#(.+)$/i.exec(link); // some systems normalize "join#" to "join/#"
  if (!m) return null;
  let u: URL;
  try { u = new URL(decodeURIComponent(m[1])); } catch { return null; }
  const id = /^\/r\/([^/]+)$/.exec(u.pathname)?.[1], key = /^#key=([A-Za-z0-9_-]{1,200})$/.exec(u.hash)?.[1];
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.search || !isId(id) || !key) return null;
  return `${u.origin}/r/${id}#key=${key}`;
}
export const inviteFromArgs = (argv: string[]) => argv.map(inviteFrom).find(Boolean) ?? null;

export const isWeb = (url: string) => { try { return /^https?:$/.test(new URL(url).protocol); } catch { return false; } };
export const sameOrigin = (url: string, base: string) => { try { return new URL(url).origin === new URL(base).origin; } catch { return false; } };
// What the window's network layer may fetch: the local server (http and ws) and data already in the page.
export const mayFetch = (url: string, base: string) => /^(data|blob):/.test(url) || sameOrigin(url.replace(/^ws:/, 'http:'), base);

// The usual port when it is free, otherwise 0 (the system picks one).
export const freePort = (port: number, host: string) => new Promise<number>(ok => {
  const s = createServer();
  s.once('error', () => ok(0));
  s.listen(port, host, () => s.close(() => ok(port)));
});

type Box = { x: number; y: number; width: number; height: number };
export const MIN = { width: 900, height: 600 };
// Saved window bounds, if they are sane and still on a connected screen; otherwise a default size.
export function windowBox(saved: any, screens: Box[]): Partial<Box> {
  const ok = saved && ['x', 'y', 'width', 'height'].every(k => Number.isFinite(saved[k]));
  if (!ok) return { width: 1240, height: 820 };
  const size = { width: Math.max(MIN.width, saved.width), height: Math.max(MIN.height, saved.height) };
  // The title bar's middle must be on a screen, or the window could not be dragged back.
  const x = saved.x + size.width / 2, y = saved.y + 10;
  return screens.some(s => x >= s.x && x < s.x + s.width && y >= s.y && y < s.y + s.height) ? { x: saved.x, y: saved.y, ...size } : size;
}

/** Copies the data folder of an earlier version, once. A copy that fails halfway leaves nothing behind and throws: going on would create `home`, and then nobody would try again. */
export function adopt(old: string, home: string) {
  if (existsSync(home) || !existsSync(old)) return false;
  const half = `${home}.copy`;
  try { rmSync(half, { recursive: true, force: true }); cpSync(old, half, { recursive: true }); renameSync(half, home); return true; } catch (e: any) {
    rmSync(half, { recursive: true, force: true });
    throw new Error(`Your rooms and settings from Murmur, the earlier version, could not be copied: ${e.message}\n\nTo start without them, move this folder somewhere else:\n${old}`);
  }
}
