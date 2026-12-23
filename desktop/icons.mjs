// Renders icon.svg to icon.png (Windows, Linux: edge to edge) and icon-mac.png (Apple's grid: 824 of 1024 px).
// Run after changing the SVG: npx electron desktop/icons.mjs. electron-builder makes the .icns and .ico from these.
import { app, BrowserWindow } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
const at = f => new URL(f, import.meta.url);
app.dock?.hide();
app.whenReady().then(async () => { // not a top-level await: Electron only gets ready after this file has loaded
  const w = new BrowserWindow({ show: false }), svg = readFileSync(at('icon.svg'), 'utf8');
  await w.loadURL('data:text/html,');
  const png = (size, inner) => w.webContents.executeJavaScript(`(async () => {
    const i = new Image(); i.src = ${JSON.stringify('data:image/svg+xml,' + encodeURIComponent(svg.replace('<svg ', '<svg width="1024" height="1024" ')))}; await i.decode();
    const c = Object.assign(document.createElement('canvas'), { width: ${size}, height: ${size} });
    c.getContext('2d').drawImage(i, ${(size - inner) / 2}, ${(size - inner) / 2}, ${inner}, ${inner}); return c.toDataURL('image/png').split(',')[1]; })()`);
  const save = async (f, ...a) => writeFileSync(f, Buffer.from(await png(...a), 'base64'));
  await save(at('icon.png'), 1024, 1024);
  await save(at('icon-mac.png'), 1024, 824);
  for (const s of process.argv[2] ? [16, 32, 512] : []) await save(`${process.argv[2]}/icon-${s}.png`, s, s); // previews
  app.quit();
});
