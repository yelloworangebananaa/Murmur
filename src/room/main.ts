#!/usr/bin/env node
// `npm start`: runs this computer's Overprint and opens it in the browser. Create or join a room there.
import { execFile } from 'node:child_process';
import { createPeer } from './peer.ts';
import { overprintHome } from '../node/config.ts';

const e = process.env;
const peer = await createPeer({ home: overprintHome(), port: e.OVERPRINT_UI_PORT ? Number(e.OVERPRINT_UI_PORT) : undefined,
  hubPort: e.OVERPRINT_PORT ? Number(e.OVERPRINT_PORT) : undefined, hubHost: e.OVERPRINT_HOST });
console.log(`\n  Overprint is running: ${peer.url}\n  Keep this window open while you work. Ctrl+C to stop.\n`);
if (!e.OVERPRINT_NO_OPEN && process.stdout.isTTY) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [peer.url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', peer.url]] : ['xdg-open', [peer.url]];
  execFile(cmd, args, () => {});
}
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, async () => { await peer.close(); process.exit(0); });
