// merge3 without a git binary: same results and conflict markers as `git merge-file` gave before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { merge3 } from '../src/room/room.ts';

const m = (a: string, o: string, b: string) => { const r = merge3(Buffer.from(a), Buffer.from(o), Buffer.from(b))!; return [String(r.out), r.clean]; };

test('merge3: works with no git on PATH', () => {
  const path = process.env.PATH;
  process.env.PATH = '';
  try { assert.deepEqual(m('A\nb\nc\n', 'a\nb\nc\n', 'a\nb\nC\n'), ['A\nb\nC\n', true]); } finally { process.env.PATH = path; }
});

test('merge3: conflict markers match git, including a missing last newline and lines both sides share', () => {
  assert.deepEqual(m('X\nb\n', 'a\nb\n', 'Y\nb\n'), ['<<<<<<< theirs\nX\n=======\nY\n>>>>>>> yours\nb\n', false]);
  assert.deepEqual(m('X', 'a', 'Y'), ['<<<<<<< theirs\nX\n=======\nY\n>>>>>>> yours\n', false]);
  assert.deepEqual(m('same\n', 'a\n', 'same\n'), ['same\n', true]); // the same edit twice is not a conflict
  // Both sides created the file: only what differs is marked.
  assert.deepEqual(m('top\nX\n', '', 'top\nY\n'), ['top\n<<<<<<< theirs\nX\n=======\nY\n>>>>>>> yours\n', false]);
});

test('merge3: bytes that are not UTF-8 and CRLF line ends survive', () => {
  const l1 = (s: string) => Buffer.from(s, 'latin1');
  const r = merge3(l1('caf\xe9!\r\nb\r\nc\r\n'), l1('caf\xe9\r\nb\r\nc\r\n'), l1('caf\xe9\r\nb\r\nC\r\n'))!;
  assert.deepEqual(r, { out: l1('caf\xe9!\r\nb\r\nC\r\n'), clean: true });
});
