// API providers saved on this computer. A key is sealed by the vault, belongs to one address, and leaves this module
// only through get() and requests to that address.
import { readFileSync, writeFileSync, renameSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { newId, sanitize } from '../shared.ts';
import { apiRoot, cleanUrl, listModels, type Provider, type Style } from './api.ts';

export type Vault = { kind: 'os' | 'file'; seal(s: string): string; open(s: string): string };
export type ProviderView = { id: string; name: string; style: Style; baseUrl: string; hasKey: boolean };
export type ProviderDraft = { id?: string; name?: string; style: Style; baseUrl: string; key?: string | null }; // key: empty = unchanged, null = remove
type Saved = { id: string; name: string; style: Style; baseUrl: string; key?: string }; // key: sealed

export const OLLAMA = 'http://127.0.0.1:11434', LOCAL_API = `${OLLAMA}/v1`; // where agents reach a model from the setup
const LOCAL: [string, string][] = [['Ollama', OLLAMA], ['LM Studio', 'http://127.0.0.1:1234']];
const LOCAL_MS = 1000;

// For computers without an OS keychain: hides keys from backups and casual reading, not from programs run by this user.
export function fileVault(home: string): Vault {
  const file = join(home, 'vault.key');
  mkdirSync(home, { recursive: true });
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('base64'), { mode: 0o600, flag: 'wx' });
  const k = Buffer.from(readFileSync(file, 'utf8'), 'base64');
  return {
    kind: 'file',
    seal(s) { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', k, iv), d = Buffer.concat([c.update(s, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), d]).toString('base64'); },
    open(s) { const b = Buffer.from(s, 'base64'), c = createDecipheriv('aes-256-gcm', k, b.subarray(0, 12), { authTagLength: 16 }); c.setAuthTag(b.subarray(12, 28)); return Buffer.concat([c.update(b.subarray(28)), c.final()]).toString('utf8'); },
  };
}

export function createProviders(home: string, vault: Vault) {
  const file = join(home, 'providers.json');
  let all: Saved[] = [];
  if (existsSync(file)) try {
    all = JSON.parse(readFileSync(file, 'utf8')).filter((x: any) => x && typeof x.id === 'string' && typeof x.baseUrl === 'string');
  } catch { renameSync(file, `${file}.bad-${Date.now()}`); } // set aside, so the next save does not destroy it

  const view = (x: Saved): ProviderView => ({ id: x.id, name: x.name, style: x.style, baseUrl: x.baseUrl, hasKey: !!x.key });
  function store(next: Saved[]) {
    mkdirSync(home, { recursive: true });
    const tmp = `${file}.${newId()}.tmp`;
    try { writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600, flag: 'wx' }); renameSync(tmp, file); } finally { rmSync(tmp, { force: true }); }
    all = next;
  }
  const find = (id: string) => {
    const x = all.find(y => y.id === id);
    if (!x) throw new Error('That provider is no longer saved');
    return x;
  };
  const keyOf = (x: Saved) => {
    if (!x.key) return undefined;
    try { return vault.open(x.key); } catch { throw new Error(`The saved key for "${x.name}" cannot be opened on this computer. Enter it again.`); }
  };
  function check(d: ProviderDraft) {
    if (d.style !== 'openai' && d.style !== 'anthropic') throw new Error('Choose an API style: openai or anthropic');
    const baseUrl = cleanUrl(d.baseUrl), key = typeof d.key === 'string' ? d.key.trim() : '';
    if (!/^[\x21-\x7e]*$/.test(key)) throw new Error('The key has spaces or characters that cannot be part of a key. Copy it again.');
    const old = d.id === undefined ? undefined : find(d.id);
    // A saved key never follows a changed address: that would hand it to whoever runs the new one.
    return { baseUrl, key, old, keep: !!old && d.key !== null && apiRoot(old.baseUrl) === apiRoot(baseUrl) };
  }

  return {
    list: () => all.map(view),
    save(d: ProviderDraft): ProviderView {
      const { baseUrl, key, old, keep } = check(d);
      const x: Saved = { id: old?.id ?? newId(), name: sanitize(d.name, 60).trim() || new URL(baseUrl).hostname, style: d.style, baseUrl };
      let sealed = keep ? old!.key : undefined;
      if (key) try { sealed = vault.seal(key); } catch { throw new Error('This computer could not store the key safely'); }
      if (sealed) x.key = sealed;
      store(old ? all.map(y => (y === old ? x : y)) : [...all, x]);
      return view(x);
    },
    remove(id: string) { store(all.filter(x => x.id !== id)); },
    // With the key: for running turns only, never for the UI.
    get(id: string): (Provider & { id: string; name: string }) | undefined {
      const x = all.find(y => y.id === id);
      return x && { id: x.id, name: x.name, style: x.style, baseUrl: x.baseUrl, key: keyOf(x) };
    },
    async models(v: string | ProviderDraft): Promise<string[]> {
      if (typeof v === 'string') { const x = find(v); return listModels({ ...x, key: keyOf(x) }); }
      const { baseUrl, key, old, keep } = check(v);
      return listModels({ style: v.style, baseUrl, key: key || (keep ? keyOf(old!) : undefined) });
    },
    // Model servers running on this computer. One that is running without models is still listed.
    async local(where = LOCAL): Promise<{ name: string; baseUrl: string; models: string[] }[]> {
      const found = await Promise.all(where.map(async ([name, url]) => {
        try { return [{ name, baseUrl: apiRoot(url), models: (await listModels({ style: 'openai', baseUrl: url }, LOCAL_MS)).filter(m => !/\bembed/i.test(m)) }]; } catch { return []; }
      }));
      return found.flat();
    },
  };
}
