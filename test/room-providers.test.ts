// Saved API providers: where keys go, and the many places they must not go.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type RequestListener } from 'node:http';
import { mkdtempSync, readFileSync, statSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createProviders, fileVault, type Vault } from '../src/room/providers.ts';

const KEY = 'sk-test-abcdefghijklmnop1234';
const temp = () => mkdtempSync(join(tmpdir(), 'overprint-prov-'));
const vault: Vault = { kind: 'file', seal: s => Buffer.from(s).toString('hex'), open: s => Buffer.from(s, 'hex').toString() };
const closers: (() => void)[] = [];
after(() => closers.forEach(f => f()));
async function serve(h: RequestListener) {
  const s = createServer(h);
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r));
  closers.push(() => { s.closeAllConnections(); s.close(); });
  return `http://127.0.0.1:${(s.address() as any).port}`;
}
const json = (o: unknown, status = 200): RequestListener => (_q, r) => { r.writeHead(status, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };

test('save, list, get and reload; the key is sealed, never in views, file mode 0600', () => {
  const home = temp(), p = createProviders(home, vault);
  const v = p.save({ name: ' My API ', style: 'openai', baseUrl: 'https://api.example.com/v1/', key: ` ${KEY}\n` });
  assert.deepEqual(v, { id: v.id, name: 'My API', style: 'openai', baseUrl: 'https://api.example.com/v1', hasKey: true });
  assert.deepEqual(p.list(), [v]);
  assert.equal(p.get(v.id)!.key, KEY);
  assert.equal(p.get('nope'), undefined);
  const file = join(home, 'providers.json');
  assert.ok(!readFileSync(file, 'utf8').includes(KEY));
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(home), ['providers.json']);
  const again = createProviders(home, vault);
  assert.deepEqual(again.list(), [v]);
  assert.equal(again.get(v.id)!.key, KEY);
  again.remove(v.id);
  assert.deepEqual(createProviders(home, vault).list(), []);
});

test('a stored key stays with its address', () => {
  const p = createProviders(temp(), vault);
  const { id } = p.save({ name: 'a', style: 'openai', baseUrl: 'https://a.example', key: KEY });
  const edit = (o: object) => p.save({ id, name: 'a', style: 'openai', baseUrl: 'https://a.example', ...o });
  assert.ok(edit({ name: 'renamed' }).hasKey);
  assert.ok(edit({ key: '' }).hasKey, 'an empty key field means unchanged');
  assert.ok(edit({ baseUrl: 'https://a.example/v1/chat/completions' }).hasKey, 'same API, written differently');
  assert.equal(edit({ baseUrl: 'https://b.example' }).hasKey, false);
  assert.equal(p.get(id)!.key, undefined);
  assert.equal(edit({}).hasKey, false, 'going back does not bring the key back');
  assert.ok(edit({ key: KEY }).hasKey);
  for (const baseUrl of ['http://a.example', 'https://a.example:444', 'https://a.example/other/v1']) { edit({ key: KEY }); assert.equal(edit({ baseUrl }).hasKey, false, baseUrl); }
  edit({ key: KEY });
  assert.equal(edit({ key: null }).hasKey, false);
});

test('bad input is refused without repeating the key', () => {
  const p = createProviders(temp(), vault), good = { name: 'a', style: 'openai' as const, baseUrl: 'https://a.example' };
  const bad = (o: any, re: RegExp) => assert.throws(() => p.save({ ...good, ...o }), (e: Error) => re.test(e.message) && !e.message.includes(KEY));
  for (const baseUrl of ['file:///etc/passwd', 'ftp://a', 'javascript:alert(1)', '', 'not a url', undefined]) bad({ baseUrl, key: KEY }, /address|http/);
  bad({ baseUrl: `https://user:${KEY}@a.example` }, /key field/);
  bad({ style: 'other' }, /style/);
  bad({ key: `${KEY}\u2026` }, /key/);
  bad({ key: `${KEY} ${KEY}` }, /key/);
  bad({ id: 'missing' }, /no longer/);
  assert.equal(p.save({ ...good, baseUrl: `https://a.example/v1?key=${KEY}#x` }).baseUrl, 'https://a.example/v1');
  assert.equal(p.save({ ...good, name: '' }).name, 'a.example');
});

test('a key the vault cannot open gives a plain error, and a broken file is set aside', () => {
  const home = temp();
  const { id } = createProviders(home, vault).save({ name: 'Work', style: 'openai', baseUrl: 'https://a.example', key: KEY });
  const locked = createProviders(home, { ...vault, open() { throw new Error(`cannot open ${KEY}`); } });
  assert.throws(() => locked.get(id), (e: Error) => /Work.*again/.test(e.message) && !e.message.includes(KEY));
  assert.equal(locked.list().length, 1);
  const full = createProviders(temp(), { ...vault, seal(s) { throw new Error(`no keychain for ${s}`); } });
  assert.throws(() => full.save({ style: 'openai', baseUrl: 'https://a.example', key: KEY }), (e: Error) => /could not store/.test(e.message) && !e.message.includes(KEY));
  writeFileSync(join(home, 'providers.json'), '{oops');
  assert.deepEqual(createProviders(home, vault).list(), []);
  assert.ok(readdirSync(home).some(f => f.startsWith('providers.json.bad')));
});

test('models: by id, by draft, both styles; a draft for another address never gets the stored key', async () => {
  const seen: any[] = [];
  const h: RequestListener = (q, r) => { seen.push([q.url, q.headers.authorization, q.headers['x-api-key'], q.headers['anthropic-version']]); json({ data: [{ id: 'm1' }, { id: 'm2' }, { id: 'm1' }, { nope: 1 }] })(q, r); };
  const a = await serve(h), b = await serve(h), p = createProviders(temp(), vault);
  const { id } = p.save({ name: 'a', style: 'openai', baseUrl: a, key: KEY });
  assert.deepEqual(await p.models(id), ['m1', 'm2']);
  assert.deepEqual(seen.pop(), ['/v1/models', `Bearer ${KEY}`, undefined, undefined]);
  await p.models({ id, style: 'openai', baseUrl: b });
  assert.equal(seen.pop()[1], undefined);
  await p.models({ id, style: 'openai', baseUrl: `${a}/v1/` });
  assert.equal(seen.pop()[1], `Bearer ${KEY}`);
  await p.models({ style: 'anthropic', baseUrl: b, key: 'draft-key' });
  const [url, , x, version] = seen.pop();
  assert.match(url, /^\/v1\/models\?limit=1000$/); assert.equal(x, 'draft-key'); assert.ok(version);
  await assert.rejects(p.models('missing'), /no longer/);
});

test('models: errors are plain and never contain the key, even when the server echoes it', async () => {
  const p = createProviders(temp(), vault);
  const echo = await serve(json({ error: { message: `bad key ${KEY} (${encodeURIComponent(KEY)})` } }, 401));
  await assert.rejects(p.models({ style: 'openai', baseUrl: echo, key: KEY }), (e: Error) => /API key/.test(e.message) && !e.message.includes(KEY));
  const html = await serve((_q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<html>hi</html>'); });
  await assert.rejects(p.models({ style: 'openai', baseUrl: html }), /address/);
  const hit: any[] = [];
  const other = await serve((q, r) => { hit.push(q.headers); json({ data: [] })(q, r); });
  const redir = await serve((_q, r) => { r.writeHead(307, { location: `${other}/v1/models?k=${KEY}` }); r.end(); });
  await assert.rejects(p.models({ style: 'openai', baseUrl: redir, key: KEY }), (e: Error) => /redirects/.test(e.message) && !e.message.includes(KEY));
  assert.equal(hit.length, 0);
});

test('local servers: found in parallel, empty ones kept, silent and foreign ones skipped', async () => {
  const p = createProviders(temp(), vault);
  const ollama = await serve(json({ object: 'list', data: null })), lm = await serve(json({ data: [{ id: 'qwen' }, { id: 'text-embedding-nomic' }] }));
  const web = await serve((_q, r) => r.end('<html>')), silent = await serve(() => {});
  const t0 = Date.now();
  assert.deepEqual(await p.local([['Ollama', ollama], ['LM Studio', lm], ['Web', web], ['Silent', silent], ['Silent 2', silent], ['Down', 'http://127.0.0.1:1']]),
    [{ name: 'Ollama', baseUrl: `${ollama}/v1`, models: [] }, { name: 'LM Studio', baseUrl: `${lm}/v1`, models: ['qwen'] }]);
  assert.ok(Date.now() - t0 < 2500);
  assert.ok(Array.isArray(await p.local())); // whatever runs on this computer
});

test('fileVault seals with a key file only the owner can read', () => {
  const home = temp(), v = fileVault(home), s = v.seal(KEY);
  assert.equal(v.kind, 'file');
  assert.ok(!s.includes(KEY)); assert.notEqual(s, v.seal(KEY));
  assert.equal(fileVault(home).open(s), KEY);
  assert.throws(() => fileVault(temp()).open(s));
  if (process.platform !== 'win32') assert.equal(statSync(join(home, 'vault.key')).mode & 0o777, 0o600);
});
