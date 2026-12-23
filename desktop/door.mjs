// Builds the program in door/ into build/door, with the licenses of everything in it. Needs Go (https://go.dev/dl).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)), out = join(root, 'build', 'door'), WIN = process.platform === 'win32';
const go = (...args) => execFileSync('go', args, { cwd: join(root, 'door'), encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, CGO_ENABLED: '0' } });
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
go('build', '-trimpath', '-ldflags=-s -w', '-o', join(out, WIN ? 'door.exe' : 'door'), '.');
const used = [...new Set(go('list', '-deps', '-f', '{{with .Module}}{{if .Version}}{{.Path}} {{.Version}}\t{{.Dir}}{{end}}{{end}}', '.').split(/\r?\n/).filter(Boolean))].sort();
const texts = [['Go', go('env', 'GOROOT').trim()], ...used.map(l => l.split('\t'))].map(([name, dir]) => {
  const files = readdirSync(dir, { withFileTypes: true }).filter(f => f.isFile() && /^(licen[cs]e|copying|notice)/i.test(f.name)).map(f => f.name);
  if (!files.length) throw new Error(`no license found for ${name}`);
  return `${name}\n\n${files.map(f => readFileSync(join(dir, f), 'utf8').trim()).join('\n\n')}\n`;
});
writeFileSync(join(out, 'THIRD-PARTY.txt'), texts.join(`\n${'-'.repeat(72)}\n\n`));
