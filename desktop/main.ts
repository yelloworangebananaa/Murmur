// Overprint desktop: runs this computer's peer inside Electron's main process and shows its page in a locked-down window.
import { app, BrowserWindow, Menu, dialog, safeStorage, screen, session, shell } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPeer, ROOM_UI_PORT } from '../src/room/peer.ts';
import { fixPath } from '../src/room/clis.ts';
import { MIN, adopt, freePort, inviteFrom, inviteFromArgs, isWeb, mayFetch, sameOrigin, windowBox } from './lib.ts';

const MAC = process.platform === 'darwin';
const e = process.env;
if (e.OVERPRINT_HOME) app.setPath('userData', join(e.OVERPRINT_HOME, 'electron')); // a separate home is a separate app, also for the one-instance lock
// Not ~/.overprint: `npm start` uses that, and two running Overprints must not write the same room.json.
const home = e.OVERPRINT_HOME ?? join(app.getPath('userData'), 'room');
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url)); // see build.mjs for the layout

let peer: Awaited<ReturnType<typeof createPeer>> | null = null;
let win: BrowserWindow | null = null;
let invite = inviteFromArgs(process.argv); // waiting for a window

// ---------------- window ----------------
const boxFile = () => join(app.getPath('userData'), 'window.json');
function saveBox() {
  if (win) try { writeFileSync(boxFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch {}
}
function show() {
  if (!peer) return; // still starting, or quitting
  if (!win) {
    let saved: any;
    try { saved = JSON.parse(readFileSync(boxFile(), 'utf8')); } catch {}
    const w = win = new BrowserWindow({
      ...windowBox(saved, screen.getAllDisplays().map(d => d.workArea)), minWidth: MIN.width, minHeight: MIN.height,
      title: 'Overprint', show: false, autoHideMenuBar: true, ...(MAC ? {} : { icon: here('./icon.png') }),
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, devTools: !app.isPackaged },
    });
    if (saved?.maximized) w.maximize();
    w.once('ready-to-show', () => w.show());
    w.on('close', saveBox);
    w.on('closed', () => { if (win === w) win = null; });
    w.webContents.on('will-prevent-unload', ev => ev.preventDefault()); // a page can never block closing
    w.webContents.on('render-process-gone', (_ev, d) => { if (d.reason !== 'clean-exit' && win === w) w.reload(); });
    void load();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
  if (invite) void load();
}
async function load() {
  const w = win!, url = peer!.url + '/' + (invite ? `#join=${encodeURIComponent(invite)}` : '');
  invite = null;
  try {
    // Only the #fragment differs from the open page, which would not load anything. Leave first, so the page always starts with it.
    if (w.webContents.getURL()) await w.loadURL('about:blank');
    await w.loadURL(url);
    w.webContents.navigationHistory.clear();
  } catch (err) { if (!w.isDestroyed()) console.error('page load:', err); }
}
function openInvite(link: string | null) {
  invite = link ?? invite;
  if (MAC) app.focus({ steal: true });
  show();
}

// Only the peer's own page runs in a window. Web links go to the browser; everything else is refused.
app.on('web-contents-created', (_ev, c) => {
  const guard = (ev: Electron.Event<{ url: string; isMainFrame?: boolean }>) => {
    if (peer && sameOrigin(ev.url, peer.url)) return;
    ev.preventDefault();
    if (ev.isMainFrame !== false && isWeb(ev.url)) void shell.openExternal(ev.url);
  };
  c.on('will-frame-navigate', guard);
  c.on('will-redirect', guard);
  c.on('will-attach-webview', ev => ev.preventDefault());
  c.setWindowOpenHandler(({ url }) => { if (isWeb(url)) void shell.openExternal(url); return { action: 'deny' }; });
  c.on('context-menu', (_e, p) => {
    if (p.isEditable) Menu.buildFromTemplate([{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { type: 'separator' }, { role: 'selectAll' }]).popup();
    else if (p.selectionText.trim()) Menu.buildFromTemplate([{ role: 'copy' }]).popup();
  });
});
function lockSession() {
  const s = session.defaultSession, ok = (permission: string, origin: string) => permission === 'clipboard-sanitized-write' && !!peer && sameOrigin(origin, peer.url);
  s.setPermissionRequestHandler((_c, permission, cb, d) => cb(ok(permission, d.requestingUrl)));
  s.setPermissionCheckHandler((_c, permission, origin) => ok(permission, origin));
  s.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !(peer && mayFetch(d.url, peer.url)) && !/^(devtools|about):/.test(d.url) }));
}
function menu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(MAC ? [{ role: 'appMenu' as const }] : []),
    { role: 'fileMenu' }, { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' as const }]), { type: 'separator' },
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
    { role: 'help', submenu: [{ label: 'Overprint on GitHub', click: () => void shell.openExternal('https://github.com/yelloworangebananaa/Overprint') }] },
  ]));
}

// ---------------- peer ----------------
// Undefined means the peer uses its own 'file' vault, encrypted with a key kept in a private file.
function vault() {
  // macOS always has the Keychain. Asking it here would open a password prompt at launch, so wait until a key is saved.
  const real = MAC || (safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'));
  return real ? { kind: 'os' as const, seal: (s: string) => safeStorage.encryptString(s).toString('base64'), open: (s: string) => safeStorage.decryptString(Buffer.from(s, 'base64')) } : undefined;
}
async function pickFolder() {
  const o = { title: 'Choose a folder for Overprint', properties: ['openDirectory', 'createDirectory'] as const satisfies string[] };
  const r = await (win ? dialog.showOpenDialog(win, { ...o, properties: [...o.properties] }) : dialog.showOpenDialog({ ...o, properties: [...o.properties] }));
  return r.canceled ? '' : r.filePaths[0] ?? '';
}
async function start() {
  for (;;) {
    try {
      // Overprint was called Murmur until 1.0. Take its room, agents and settings along once, and leave the old folder as it is.
      if (!e.OVERPRINT_HOME) adopt(join(app.getPath('appData'), 'Murmur', 'room'), home);
      await fixPath(); // an app opened from Finder or the Dock does not get the shell's PATH, so it would not find claude or codex
      peer = await createPeer({ home, port: await freePort(ROOM_UI_PORT, '127.0.0.1'), hubHost: e.OVERPRINT_HOST, ...(app.isPackaged ? { door: join(process.resourcesPath, 'door') } : {}),
        vault: vault(), pickFolder, assets: { web: here('./web/'), hl: here('./hl.js') } });
      return show();
    } catch (err: any) {
      const { response } = await dialog.showMessageBox({ type: 'error', title: 'Overprint', message: 'Overprint could not start', buttons: ['Try again', 'Quit'], cancelId: 1,
        detail: `${err instanceof SyntaxError ? 'A saved settings file is damaged. Move room.json out of the folder below, then try again.\n\n' : ''}${err?.message ?? err}\n\nOverprint keeps its data in:\n${home}` });
      if (response === 1) return app.quit();
    }
  }
}

// ---------------- app ----------------
if (!app.requestSingleInstanceLock()) app.exit(0); // the first Overprint gets our argv as 'second-instance'
else {
  try { process.chdir(homedir()); } catch {} // Finder starts apps in "/"
  app.on('second-instance', (_ev, argv) => openInvite(inviteFromArgs(argv)));
  app.on('open-url', (ev, url) => { ev.preventDefault(); openInvite(inviteFrom(url)); }); // macOS
  app.on('activate', show); // Dock click after the window was closed
  app.on('window-all-closed', () => { if (!MAC) app.quit(); }); // on macOS the room and its agents keep running

  // Quit waits for the peer: agents are stopped and the hosted room is saved.
  let stopping = false;
  app.on('before-quit', ev => {
    ev.preventDefault();
    if (stopping) return;
    stopping = true;
    saveBox(); win?.destroy();
    const p = peer, wait = (ms: number) => new Promise(r => setTimeout(r, ms));
    peer = null;
    void (async () => {
      await Promise.race([p?.close().catch(err => console.error('close:', err)), wait(5000)]);
      // An agent that ignores SIGTERM is killed a few seconds later, by a timer in this process. Stay until it is gone.
      for (const end = Date.now() + 5000; process.getActiveResourcesInfo().includes('ProcessWrap') && Date.now() < end;) await wait(50);
      app.exit(0);
    })();
  });

  if (process.platform === 'win32') {
    app.setAppUserModelId('io.github.yelloworangebananaa.overprint');
    if (app.isPackaged) app.setAsDefaultProtocolClient('overprint'); // macOS and Linux get this from the package itself
  }
  void app.whenReady().then(() => { menu(); lockSession(); return start(); });
}
