// Static checks for the room UI: modules parse, every id used exists, no remote URLs, no unsafe HTML.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const read = (f: string) => readFileSync(new URL(`../src/room/web/${f}`, import.meta.url), 'utf8');
const JS = ['app.js', 'ui.js', 'work.js', 'setup.js', 'jobs.js', 'wizard.js', 'theme.js'], html = read('index.html');

for (const f of JS) test(`${f}: parses, uses ids that exist, and has no HTML sinks`, () => {
  const js = read(f);
  const r = spawnSync(process.execPath, ['--check', '--input-type=module'], { input: js });
  assert.equal(r.status, 0, String(r.stderr));
  for (const [, id] of js.matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(html.includes(`id="${id}"`), `${f} uses #${id}`);
  // One exception: highlighted code, which is escaped by hljs or esc().
  assert.equal([...js.matchAll(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/g)].length, f === 'work.js' ? 1 : 0);
  assert.doesNotMatch(js, /\b(alert|confirm|prompt)\(/, 'Electron has no prompt(); use the app dialogs');
});

test('page and styles load nothing from the network and run no inline script', () => {
  assert.doesNotMatch(html.replace(/<a [^>]*>/g, '') + read('app.css'), /(src|href)="https?:|url\(["']?https?:/); // links people click are fine
  assert.doesNotMatch(html, /<script(?![^>]*src=)|\son\w+=/);
});
