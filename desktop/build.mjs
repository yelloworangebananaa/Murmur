// Bundles the app into build/app (or the folder given as an argument). That folder is all that ships: no node_modules.
//   package.json  THIRD-PARTY.txt  room/main.js  room/web/*  room/hl.js  room/icon.png
import { build } from 'esbuild';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)), out = resolve(process.argv[2] ?? join(root, 'build', 'app'));
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'room'), { recursive: true });
const { metafile } = await build({
  metafile: true,
  absWorkingDir: root, entryPoints: [join(root, 'desktop', 'main.ts')], outfile: join(out, 'room', 'main.js'), bundle: true,
  platform: 'node', format: 'esm', target: 'node24', external: ['electron'], logLevel: 'warning',
  // CommonJS packages (ws, shell-quote) call require() for Node's own modules. Package lookups have no node_modules
  // to look in, so they must not throw; the real paths are passed in as `assets`.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url); const __resolve = s => new URL(s, import.meta.url).href;" },
  define: { 'import.meta.resolve': '__resolve' },
});
const copy = (from, to) => cpSync(join(root, from), join(out, to), { recursive: true });
copy('src/room/web', 'room/web');
copy('node_modules/@highlightjs/cdn-assets/es/highlight.min.js', 'room/hl.js');
copy('desktop/icon.png', 'room/icon.png');
// The licenses of the bundled packages ask to be shipped along.
const used = new Set([...Object.keys(metafile.inputs).map(f => /^.*node_modules\/((@[^/]+\/)?[^/]+)/.exec(f)?.[0]).filter(Boolean), 'node_modules/@highlightjs/cdn-assets']);
writeFileSync(join(out, 'THIRD-PARTY.txt'), [...used].sort().map(d => {
  const f = readdirSync(join(root, d)).find(f => /^licen[cs]e/i.test(f)), { name, version, license } = JSON.parse(readFileSync(join(root, d, 'package.json'), 'utf8'));
  return `${name} ${version} (${license})\n\n${f ? readFileSync(join(root, d, f), 'utf8').trim() : ''}\n`;
}).join('\n' + '-'.repeat(72) + '\n\n'));
const { version, description, license } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
writeFileSync(join(out, 'package.json'), JSON.stringify({ name: 'overprint', productName: 'Overprint', version, description, license, type: 'module', main: 'room/main.js',
  desktopName: 'overprint.desktop', homepage: 'https://github.com/yelloworangebananaa/Overprint', author: { name: 'Overprint', email: 'noreply@github.com' } }, null, 2));
