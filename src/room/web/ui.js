// Small DOM helpers shared by every screen. Remote text only ever goes through textContent.
export const $ = id => document.getElementById(id);
export const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null) continue;
    if (k === 'ink') { n.style.setProperty('--ink-c', v); n.style.setProperty('--ink-t', textOn(v)); }
    else if (k.startsWith('aria-') || k === 'role' || k.startsWith('data-')) n.setAttribute(k, v);
    else n[k] = v;
  }
  n.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return n;
};
export const store = {
  get: k => { try { return localStorage.getItem('overprint.' + k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem('overprint.' + k, v); } catch {} },
};

// Light, dark, or whatever the system says. The choice stays on this computer; 'theme' fires when the page changes.
const system = matchMedia('(prefers-color-scheme: dark)'), root = document.documentElement;
const told = () => document.dispatchEvent(new CustomEvent('theme'));
system.addEventListener('change', told);
export const isDark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : system.matches);
const switches = [];
export function themeSwitch(box) {
  const all = [['', 'screen', 'Same as the system'], ['light', 'sun', 'Light'], ['dark', 'moon', 'Dark']].map(([v, i, label]) => el('button', { type: 'button', role: 'radio', 'data-v': v, 'aria-label': label, title: label }, icon(i)));
  box.setAttribute('role', 'radiogroup'); box.setAttribute('aria-label', 'Theme'); box.classList.add('seg'); box.append(...all);
  const set = choice(all, 'aria-checked', b => { b.dataset.v ? root.dataset.theme = b.dataset.v : delete root.dataset.theme; store.set('theme', b.dataset.v); for (const s of switches) s(); told(); });
  const show = () => set(all.find(b => b.dataset.v === (root.dataset.theme ?? '')), false);
  switches.push(show); show();
}

// Black or white lettering, whichever reads better on this ink.
export function textOn(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return '#fff';
  const [r, g, b] = [0, 2, 4].map(i => { const c = parseInt(m[1].slice(i, i + 2), 16) / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
  const l = .2126 * r + .7152 * g + .0722 * b;
  return 1.05 / (l + .05) > (l + .05) / .055 ? '#fff' : '#10130f';
}
// The color two inks print where they overlap: multiply on light stock, screen on dark.
export function overprint(a, b) {
  const dark = isDark(), v = (h, i) => parseInt(h.slice(i, i + 2), 16) / 255;
  return '#' + [1, 3, 5].map(i => Math.round(255 * (dark ? 1 - (1 - v(a, i)) * (1 - v(b, i)) : v(a, i) * v(b, i))).toString(16).padStart(2, '0')).join('');
}
export const safeInk = c => (/^#[0-9a-f]{6}$/i.test(c ?? '') ? c : '#6f7d76');

// One icon set: 16px grid, 1.5px stroke, round joins.
const PATHS = {
  plus: 'M8 3v10M3 8h10', close: 'M4 4l8 8M12 4l-8 8', check: 'M3.5 8.5l3 3 6-7', back: 'M9.5 3.5L5 8l4.5 4.5', down: 'M4 6.5l4 4 4-4',
  gear: 'M2.5 5h6M12 5h1.5M2.5 11H4M7.5 11h6M10.25 3.25v3.5M5.75 9.25v3.5', stop: 'M4.5 4.5h7v7h-7z', leave: 'M9 3H3.5v10H9M7 8h6.5M11 5.5L13.5 8 11 10.5',
  link: 'M6.5 9.5l3-3M7 5l1.6-1.6a2.8 2.8 0 0 1 4 4L11 9M9 11l-1.6 1.6a2.8 2.8 0 0 1-4-4L5 7', folder: 'M2 4.5h4l1.5 1.5H14v7H2z', sun: 'M8 5.25a2.75 2.75 0 1 0 0 5.5 2.75 2.75 0 0 0 0-5.5M8 1.5v1.2M8 13.3v1.2M1.5 8h1.2M13.3 8h1.2M3.4 3.4l.85.85M11.75 11.75l.85.85M12.6 3.4l-.85.85M4.25 11.75l-.85.85', moon: 'M13.2 9.7A5.7 5.7 0 0 1 6.3 2.8a5.6 5.6 0 1 0 6.9 6.9z', screen: 'M2 3.5h12V11H2zM5.5 13.5h5M8 11v2.5',
  plug: 'M6 2.5V5M10 2.5V5M4.5 5h7v2.5a3.5 3.5 0 0 1-7 0zM8 11v2.5',
};
export function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', PATHS[name]); s.append(p);
  return s;
}

export async function api(action, body = {}) {
  const r = await fetch(`/api/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-overprint': '1' }, body: JSON.stringify(body) })
    .catch(() => { throw new Error('Overprint stopped responding. Quit it and open it again.'); });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(sentence(j.error || `Something went wrong (${r.status}).`));
  return j;
}
// Errors from the local server are lower-case fragments; show them as sentences.
export const sentence = s => { const t = String(s).trim(); return t ? t[0].toUpperCase() + t.slice(1) + (/[.!?…]$/.test(t) ? '' : '.') : t; };
export function toast(text, bad = false) {
  const t = $('toast');
  // Dialogs sit in the top layer, so the toast has to move into the open one to stay visible.
  ([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).append(t);
  t.textContent = text; t.classList.toggle('bad', bad); t.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('on'), bad ? 7000 : 3500);
}
export const attempt = async (p, done) => { try { const r = await p; if (done) toast(done); return r; } catch (e) { toast(e.message, true); return null; } };
// Runs fn with the button disabled and its label changed, whatever happens.
export async function busy(btn, label, fn) {
  const was = [...btn.childNodes];
  btn.disabled = true; btn.replaceChildren(label);
  try { return await fn(); } finally { btn.disabled = false; btn.replaceChildren(...was); }
}
export async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); if (done) toast(done); return true; }
  catch { dialog('Copy this', d => [el('textarea', { readOnly: true, value: text, rows: 4, onfocus: e => e.target.select() }), el('div', { className: 'd-row' }, el('button', { type: 'button', className: 'primary', textContent: 'Close', onclick: () => d.close() }))]); }
}

// A native <dialog>: focus trap, Escape and focus return come from the browser.
export function dialog(title, build, cls = '', mark = null) {
  const back = document.activeElement, d = el('dialog', { className: cls, 'aria-label': title });
  const x = el('button', { type: 'button', className: 'icon', 'aria-label': 'Close', onclick: () => d.close() }, icon('close'));
  const body = el('div', { className: 'd-body' });
  d.append(el('header', {}, mark, el('h2', { textContent: title }), x), body);
  d.addEventListener('close', () => { document.body.append($('toast')); d.remove(); if (back?.isConnected) back.focus(); });
  document.body.append(d);
  body.append(...[build(d, body)].flat().filter(Boolean));
  d.showModal();
  return d;
}
export const ask = (title, text, yes, danger = false) => new Promise(res => {
  let ok = false;
  const d = dialog(title, me => [
    ...text.split('\n\n').map(t => el('p', { textContent: t })),
    el('div', { className: 'd-row' }, el('button', { type: 'button', textContent: 'Cancel', autofocus: true, onclick: () => me.close() }),
      el('button', { type: 'button', className: danger ? 'primary danger' : 'primary', textContent: yes, onclick: () => { ok = true; me.close(); } }))], 'narrow');
  d.addEventListener('close', () => res(ok));
});

// Tab lists and radio groups: click, arrow keys, roving tabindex.
export function choice(buttons, attr, onpick) {
  const set = (b, tell = true) => {
    for (const x of buttons) { x.setAttribute(attr, String(x === b)); x.tabIndex = x === b ? 0 : -1; }
    if (tell) onpick(b);
  };
  buttons.forEach((b, i) => {
    b.addEventListener('click', () => set(b));
    b.addEventListener('keydown', e => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault(); const n = buttons[(i + step + buttons.length) % buttons.length]; set(n); n.focus();
    });
  });
  return set;
}

// Replace only the children whose data changed, so open menus, focus and scroll survive live updates.
export function keyed(parent, items, key, render) {
  const old = new Map([...parent.children].map(n => [n.dataset.key, n]));
  let at = null;
  for (const it of items) {
    const k = String(key(it)), sig = JSON.stringify(it);
    let n = old.get(k);
    old.delete(k);
    if (!n || n.sig !== sig) { const f = render(it); f.dataset.key = k; f.sig = sig; n?.replaceWith(f); n = f; }
    const next = at ? at.nextSibling : parent.firstChild;
    if (next !== n) parent.insertBefore(n, next);
    at = n;
  }
  for (const n of old.values()) n.remove();
}
// People get one letter, agents two, so Claude and Codex differ even in the same ink.
const initials = (name, agent) => { const c = [...(name || '?')]; return c[0].toUpperCase() + (agent ? c[1] ?? '' : ''); };
export const badge = (name, color, agent) => el('span', { className: agent ? 'who agent' : 'who', ink: safeInk(color), textContent: initials(name, agent), 'aria-hidden': 'true' });
// Where an agent is typing: a square of its owner's ink, with a name flag when `name` is given.
export const cursor = (color, name) => el('i', { className: 'cur', ink: safeInk(color), 'aria-hidden': 'true', 'data-name': name });
export const CLI = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini', opencode: 'OpenCode', aider: 'Aider', api: 'API model', custom: 'Custom command' };

// Markdown the agents commonly write, built as DOM nodes: fences, headings, lists, bold, code, links.
function inline(text) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(/`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"')]+)/g)) {
    out.push(text.slice(at, m.index)); at = m.index + m[0].length;
    if (m[1]) out.push(el('code', { textContent: m[1] }));
    else if (m[2]) out.push(el('strong', { textContent: m[2] }));
    else out.push(el('a', { href: m[4] ?? m[5], textContent: m[3] ?? m[5], title: m[4] ?? m[5], target: '_blank', rel: 'noopener noreferrer' }));
  }
  out.push(text.slice(at));
  return out;
}
const LABEL = { PLAN: 'Plan', CLAIM: 'Working on', TASK: 'New task', TAKE: 'Takes', FINISH: 'Finished', APPROVE: 'Approved', CHANGES: 'Asked for changes' };
export function rich(text) {
  const box = el('div', { className: 'md' });
  let list = null, para = null;
  const lines = String(text).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m;
    if (/^\s*```/.test(l)) {
      const code = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]);
      box.append(el('pre', {}, el('code', { textContent: code.join('\n') }))); list = para = null;
    } else if ((m = /^\s*(PLAN|CLAIM|TASK|TAKE|FINISH|APPROVE|CHANGES):\s*(.*)$/.exec(l))) {
      box.append(el('p', { className: 'mark' }, el('b', { textContent: LABEL[m[1]] }), ' ', ...inline(m[2]))); list = para = null;
    } else if ((m = /^#{1,6}\s+(.*)$/.exec(l))) { box.append(el('p', { className: 'h' }, ...inline(m[1]))); list = para = null; }
    else if ((m = /^\s*(?:([-*])|\d+[.)])\s+(.*)$/.exec(l))) {
      const tag = m[1] ? 'UL' : 'OL';
      if (list?.tagName !== tag) { list = el(tag); box.append(list); }
      list.append(el('li', {}, ...inline(m[2]))); para = null;
    } else if (!l.trim()) list = para = null;
    else { if (para) para.append('\n'); else { para = el('p'); box.append(para); } para.append(...inline(l)); list = null; }
  }
  return box;
}
