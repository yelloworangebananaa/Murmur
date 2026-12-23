// The work pane: the shared task list, and the live project files.
import hljs from './hl.js';
import { $, el, icon, api, attempt, ask, choice, cursor, isDark, keyed, safeInk, store, overprint, textOn } from './ui.js';

let S = null;
export const inkOf = id => (S?.agents.find(a => a.id === id) ?? S?.peers.find(p => p.id === id))?.color; // people can own and review tasks too
export const show = choice([$('w-tasks'), $('w-files')], 'aria-selected', b => { $('tasks').hidden = b.id !== 'w-tasks'; $('files').hidden = b.id !== 'w-files'; });

// ---------------- tasks ----------------
const open = new Set(), drafts = new Map();
const STATUS = { todo: 'Up next', doing: 'Working', review: 'In review', done: 'Done' };

// The overprint mark. Owner's ink; in review the reviewer's ink overlaps it; done, both discs line up.
function mark(t) {
  const m = el('span', { className: `mark-ink ${t.status}`, 'aria-hidden': 'true' });
  if (t.owner) m.append(el('i', { ink: safeInk(t.ownerInk) }));
  if (t.reviewer) m.append(el('i', { ink: safeInk(t.reviewerInk) }));
  if (t.status === 'done') {
    const c = icon('check'), a = safeInk(t.ownerInk);
    c.style.color = t.owner ? textOn(t.reviewer ? overprint(a, safeInk(t.reviewerInk)) : a) : 'var(--ink)';
    m.append(c);
  }
  return m;
}
function sub(t) {
  if (t.needsPerson) return t.needsPerson;
  if (t.status === 'doing') return t.now ? `${t.owner.name}: ${t.now}` : `${t.owner?.name ?? 'Someone'} is on it`;
  if (t.status === 'review') return t.reviewer ? `${t.reviewer.name} is checking ${t.owner?.name ?? 'the'}${t.owner ? '’s' : ''} work` : 'Waiting for a reviewer';
  if (t.status === 'done') return t.owner ? `${t.owner.name}${t.reviewer ? `, checked by ${t.reviewer.name}` : ''}` : '';
  if (t.waiting.length) return `Waits for ${t.waiting.map(n => '#' + n).join(', ')}`;
  return t.owner ? `Next for ${t.owner.name}` : 'Free to take';
}
const act = (op, done) => attempt(api('board', op), done);
function row(t) {
  const body = el('div', { className: 't-more', id: `t-${t.id}`, hidden: !open.has(t.id) });
  const head = el('button', { type: 'button', className: 't-head', 'aria-expanded': String(open.has(t.id)), 'aria-controls': `t-${t.id}`, onclick: () => {
    open.has(t.id) ? open.delete(t.id) : open.add(t.id);
    body.hidden = !open.has(t.id); head.setAttribute('aria-expanded', String(open.has(t.id)));
  } }, mark(t), el('span', { className: 't-main' }, el('span', { className: 't-title', textContent: t.title }), el('span', { className: 't-sub', textContent: sub(t) })),
    el('span', { className: 't-state' }, el('b', { textContent: t.needsPerson ? 'Needs you' : STATUS[t.status] }), el('span', { textContent: `#${t.n}` })));

  const stuck = t.needsPerson && t.status === 'todo';
  const who = el('select', { 'aria-label': `Who does task ${t.n}`, onchange: () => !stuck && act({ op: 'assign', task: t.n, to: who.value || null }) },
    el('option', { value: '', textContent: 'Anyone' }), ...t.people.map(a => el('option', { value: a, textContent: a })));
  who.value = t.owner && t.people.includes(t.owner.name) ? t.owner.name : '';
  const btn = (text, op, cls = '') => el('button', { type: 'button', className: cls, textContent: text, onclick: () => act(op) });
  const note = el('textarea', { rows: 2, placeholder: t.needsPerson && t.status === 'todo' ? 'Tell the team what to do' : 'What should change?', 'aria-label': t.needsPerson && t.status === 'todo' ? 'Tell the team what to do' : 'What should change', value: drafts.get(t.id) ?? '', oninput: () => drafts.set(t.id, note.value) });
  // An answer goes into the task itself, with who does it, so that agent cannot start without it.
  const answer = async () => {
    const text = note.value.trim();
    if (await act({ op: 'edit', task: t.n, to: who.value || null, ...(text ? { detail: `${t.detail.slice(0, Math.max(0, 3900 - text.length))}\n\n${S.me.name}: ${text}`.trim() } : {}) })) drafts.delete(t.id);
  };
  const review = (verdict, need) => async () => {
    if (need && !note.value.trim()) return note.focus();
    if (await act({ op: 'review', task: t.n, verdict, note: note.value.trim() })) drafts.delete(t.id);
  };
  body.append(...[
    t.detail && el('p', { className: 't-detail', textContent: t.detail }),
    t.paths.length && el('p', { className: 't-paths' }, ...t.paths.map(p => el('button', { type: 'button', className: 'path', textContent: p, onclick: () => pick(p) }))),
    t.note && el('p', { className: 't-note' }, el('b', { textContent: 'Last note ' }), t.note),
    (stuck || t.status === 'review') && note,
    el('div', { className: 't-acts' },
      (t.status === 'todo' || t.status === 'doing') && el('label', {}, 'For ', who),
      t.status === 'doing' && btn('Mark finished', { op: 'finish', task: t.n }),
      t.status === 'review' && el('button', { type: 'button', textContent: 'Approve', onclick: review('approve') }),
      t.status === 'review' && el('button', { type: 'button', textContent: 'Ask for changes', onclick: review('changes', true) }),
      stuck && el('button', { type: 'button', className: 'primary', textContent: 'Try again', onclick: answer }),
      t.status === 'done' && btn('Reopen', { op: 'reopen', task: t.n }),
      el('button', { type: 'button', className: 'quiet', textContent: 'Remove', onclick: async () => {
        if (t.status === 'done' || await ask('Remove this task?', `“${t.title}” is not done yet. Files that were already changed stay as they are.`, 'Remove task', true)) act({ op: 'remove', task: t.n });
      } }))].filter(Boolean));
  return el('li', { className: `task ${t.status}${t.needsPerson ? ' stuck' : ''}`, ink: safeInk(t.ownerInk) }, head, body);
}
document.addEventListener('theme', () => S && tasksView(S)); // the check on a done task picks its color from the theme
// The job as a chain of discs, one per task: a dashed outline, a ring once someone works on it, a thicker one in review,
// solid when done. Discs are kept and changed in place, so they fill in rather than blink.
function chain(box, tasks) {
  while (box.children.length > tasks.length) box.lastChild.remove();
  tasks.forEach((t, i) => {
    const d = box.children[i] ?? box.appendChild(el('i'));
    d.className = t.needsPerson ? 'stuck' : t.status; d.style.setProperty('--ink-c', safeInk(inkOf(t.owner?.id))); d.style.setProperty('--i', i);
  });
  box.setAttribute('aria-label', `${tasks.filter(t => t.status === 'done').length} of ${tasks.length} tasks done`);
}
// What the owner is doing right now, unless that is only the title again.
const nowOf = t => { const a = t.status === 'doing' && S.agents.find(x => x.id === t.owner?.id); return a && a.status === 'working' && a.doing && a.doing !== 'thinking' && a.doing !== t.title.slice(0, 200) ? a.doing : ''; };
function reveal(id) {
  const li = $('tasks').querySelector(`[data-key="${CSS.escape(id)}"]`), head = li?.querySelector('.t-head');
  if (head?.getAttribute('aria-expanded') === 'false') head.click();
  li?.scrollIntoView({ block: 'nearest' }); li?.querySelector('textarea')?.focus();
}
export function tasksView(state) {
  S = state;
  const { tasks = [], lead } = S.board ?? {}, box = $('tasks'), left = tasks.filter(t => t.status !== 'done').length;
  const alone = S.agents.length === 0;
  if (!box.firstChild) box.append(el('div', { className: 'job' }, el('div', { className: 'job-line' }), el('div', { className: 'chain', role: 'img' })), el('ol', { className: 't-list' }), el('div', { className: 'blank' }));
  const [job, list, blank] = box.children;
  $('w-tasks').replaceChildren('Tasks', left ? el('span', { className: 'count', textContent: left }) : '');
  job.hidden = !tasks.length; list.hidden = !tasks.length; blank.hidden = !!tasks.length;
  if (!tasks.length) {
    const text = alone ? 'Add an agent first. Then write what you want built, and the lead splits it into tasks here.' : 'Write what you want built and send it as a team task. The lead splits it here, and the others pick up the parts.';
    if (blank.textContent !== text) blank.replaceChildren(el('div', { className: 'inks', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')), el('p', { textContent: text }));
    list.replaceChildren(); job.classList.remove('finished', 'fresh'); return;
  }
  const numbers = new Map(tasks.map(t => [t.n, t]));
  const names = S.agents.map(a => a.name);
  const leadName = S.agents.find(a => a.id === lead)?.name, stuck = tasks.filter(t => t.needsPerson && t.status !== 'done');
  // Fresh: it was finished just now, while someone could be looking.
  job.classList.toggle('fresh', !left && job.dataset.left > 0); job.classList.toggle('finished', !left); job.dataset.left = left;
  job.firstChild.replaceChildren(el('strong', { textContent: left ? `${tasks.length - left} of ${tasks.length} done` : tasks.length > 1 ? `All ${tasks.length} done` : 'Done' }),
    tasks.length > left ? el('button', { type: 'button', className: 'link', textContent: 'Clear done', onclick: () => act({ op: 'clear' }) }) : '',
    left && (leadName || stuck.length) ? el('div', { className: 'job-sub' }, leadName && el('span', { textContent: `${leadName} leads` }),
      stuck.length > 0 && el('button', { type: 'button', className: 'needs', textContent: `${stuck.length} ${stuck.length === 1 ? 'needs' : 'need'} you`, onclick: () => reveal(stuck[0].id) })) : '');
  chain(job.lastChild, tasks);
  keyed(list, tasks.map(t => ({ ...t, ownerInk: inkOf(t.owner?.id), reviewerInk: inkOf(t.reviewer?.id), people: names, dark: isDark(), now: nowOf(t), waiting: t.after.filter(n => numbers.get(n) && numbers.get(n).status !== 'done') })), t => t.id, row);
}

// ---------------- files ----------------
let openPath = null, openLines = [], seq = 0, follow = null;
const recent = new Map(), lastEdit = new Map(), dirs = new Set(JSON.parse(store.get('dirs') || '[]'));
const reduce = matchMedia('(prefers-reduced-motion: reduce)');

export function filesView(state) {
  S = state ?? S;
  const box = $('tree'), top = box.scrollTop, had = document.activeElement?.dataset?.path;
  if (!S.files.length) return box.replaceChildren(el('div', { className: 'blank' }, el('p', { textContent: 'This folder is empty. Files appear here as people and agents make them.' })));
  const root = {};
  for (const p of [...S.files].sort()) { let n = root; const parts = p.split('/'); for (const d of parts.slice(0, -1)) n = n[d + '/'] ??= {}; n[parts.at(-1)] = p; }
  const build = (node, prefix) => Object.keys(node).sort((a, b) => b.endsWith('/') - a.endsWith('/') || a.localeCompare(b)).map(k => {
    if (!k.endsWith('/')) {
      const p = node[k], r = recent.get(p);
      return el('button', { type: 'button', className: `file${p === openPath ? ' sel' : ''}`, 'data-path': p, onclick: () => pick(p) }, el('span', { textContent: k }), r && el('span', { className: 'by', ink: r.color, textContent: r.by }));
    }
    const dir = prefix + k, d = el('details', { open: dirs.has(dir) || (prefix === '' && S.files.length < 40 && !dirs.has('-' + dir)) }, el('summary', { textContent: k.slice(0, -1) }), el('div', {}, ...build(node[k], dir)));
    d.firstChild.onclick = () => { const on = !d.open; dirs[on ? 'add' : 'delete'](dir); dirs[on ? 'delete' : 'add']('-' + dir); store.set('dirs', JSON.stringify([...dirs])); };
    return d;
  });
  box.replaceChildren(...build(root, ''));
  box.scrollTop = top;
  if (had) box.querySelector(`[data-path="${CSS.escape(had)}"]`)?.focus();
}
const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
// Highlight the whole file so multi-line strings color right, then split per line, re-opening spans that cross a break.
function highlight(text, path) {
  const lang = /\.([^./]+)$/.exec(path)?.[1].toLowerCase();
  if (!lang || !hljs.getLanguage(lang) || text.length > 200e3) return text.split('\n').map(esc);
  const spans = [];
  return hljs.highlight(text, { language: lang, ignoreIllegals: true }).value.split('\n').map(l => {
    const pre = spans.join('');
    for (const [t] of l.matchAll(/<span[^>]*>|<\/span>/g)) t[1] === '/' ? spans.pop() : spans.push(t);
    return pre + l + '</span>'.repeat(spans.length);
  });
}
// Lines to flash: between the unchanged start and end, those that were not in the old text.
function changed(a, b) {
  let s = 0, x = a.length, y = b.length;
  while (s < x && s < y && a[s] === b[s]) s++;
  while (x > s && y > s && a[x - 1] === b[y - 1]) x--, y--;
  const old = new Set(a.slice(s, x));
  return new Set(b.slice(s, y).flatMap((l, i) => old.has(l) ? [] : [s + i]));
}
const MAX_LINES = 5000;
// Writes the file into the viewer, touching only the lines that differ, so it can keep up with someone typing.
function paint(text, path, { hot = new Set(), caret } = {}) {
  const box = $('code'), html = caret && text.length > 50e3 ? text.split('\n').map(esc) : highlight(text, path), n = Math.min(html.length, MAX_LINES);
  for (const x of box.querySelectorAll(':scope > :not(.ln), .cur')) x.remove();
  while (box.children.length > n) box.lastChild.remove();
  for (let i = 0; i < n; i++) {
    const l = box.children[i] ?? box.appendChild(el('span', { className: 'ln' })), h = html[i] || ' ';
    if (l.html !== h) l.innerHTML = l.html = h; // h is escaped by esc or hljs
    l.classList.toggle('hot', hot.has(i));
  }
  if (html.length > n) box.append(el('p', { className: 'help', textContent: `Showing the first ${MAX_LINES} of ${html.length} lines.` }));
  if (caret) box.children[caret.line]?.append(caret.node); // ponytail: at the end of the line, also when it edits the middle of one
}
async function load(path, edit) {
  const mine = ++seq, same = path === openPath, box = $('code');
  openPath = path;
  $('tree').hidden = true; $('viewer').hidden = false;
  $('v-path').textContent = path; $('v-path').title = path;
  if (!same) { $('v-by').textContent = ''; openLines = []; }
  if (edit) $('v-by').textContent = `Edited by ${edit.by}`;
  const r = await fetch(`/api/file?path=${encodeURIComponent(path)}`).catch(() => null), j = await r?.json().catch(() => ({})) ?? {};
  if (mine !== seq) return; // a newer open or edit won
  drafted = '';
  if (!r?.ok || j.binary) {
    openLines = [];
    if (!drawDraft()) box.replaceChildren(el('div', { className: 'blank' }, el('p', { textContent: j.binary ? 'This is not a text file, so there is nothing to show.' : 'This file was deleted.' })));
    return;
  }
  const lines = j.text.split('\n'), hot = same && edit ? changed(openLines, lines) : new Set(), top = box.scrollTop;
  if (edit) box.style.setProperty('--ink-c', safeInk(edit.color));
  paint(j.text, path, { hot });
  box.scrollTop = same ? top : 0;
  openLines = lines;
  if (drawDraft()) return;
  if (hot.size) {
    if (follow) box.querySelector('.hot')?.scrollIntoView({ block: 'center', behavior: reduce.matches ? 'auto' : 'smooth' });
    setTimeout(() => box.querySelectorAll('.hot').forEach(n => n.classList.remove('hot')), 1200);
  }
}

// An agent typing in a file: the text appears in its place, with the agent's cursor after it, before it is saved.
const typists = new Map(); // agent name -> { a, d }, d being what it has typed so far
let drafted = ''; // the agent whose text the viewer shows before it is in the file
function drawDraft() {
  const hit = [...typists.values()].find(x => x.d.path === openPath);
  if (!hit) return false;
  const { a, d } = hit, file = openLines.join('\n'), at = d.old === undefined ? 0 : file.indexOf(d.old);
  if (at < 0) return false; // that edit is in the file already, or the file is not the one it knows
  const before = file.slice(0, at) + d.text, node = cursor(a.color, a.name);
  $('v-by').textContent = `${a.name} is typing`;
  paint(before + (d.old === undefined ? '' : file.slice(at + d.old.length)), openPath, { caret: { line: before.split('\n').length - 1, node } });
  drafted = a.name;
  if (follow === a.name) node.scrollIntoView({ block: 'nearest' });
  return true;
}
export function typeFile(a, d) {
  const first = typists.get(a.name)?.d !== d;
  typists.set(a.name, { a, d });
  if (first) { lastEdit.set(a.name, d.path); tag(d.path, a.name, a.color); }
  if (d.path === openPath) drawDraft();
  else if (first && follow === a.name) load(d.path);
}
// The saved file takes over when it arrives. If the turn is over, whatever is on disk is the truth.
export function typeEnd(name, over) { typists.delete(name); if (over && drafted === name && openPath) load(openPath); }
// An edit that failed never arrives as a file, so its text goes when the agent stops working.
export function typeStopped(agents) { if (drafted && agents.find(a => a.name === drafted)?.status !== 'working') typeEnd(drafted, true); }

export function pick(p) {
  watch(null); show($('w-files'));
  const hit = S.files.includes(p) ? p : S.files.find(f => f.startsWith(p.replace(/\/?$/, '/')));
  if (S.files.includes(p)) return load(p);
  closeFile();
  if (hit) { const parts = p.replace(/\/$/, '').split('/'); parts.forEach((_, i) => dirs.add(parts.slice(0, i + 1).join('/') + '/')); filesView(); }
}
function closeFile() { seq++; openPath = null; openLines = []; watch(null); $('viewer').hidden = true; $('tree').hidden = false; filesView(); }
$('v-back').append(icon('back')); $('v-back').onclick = closeFile;

// Watch an agent: its edits open here as they happen.
export function watch(name) {
  follow = name;
  $('v-follow').hidden = !name;
  $('v-follow').firstElementChild.textContent = name ? `Watching ${name}` : '';
  const ink = safeInk(S?.agents.find(a => a.name === name)?.color); $('v-follow').style.setProperty('--ink-c', ink); $('v-follow').style.setProperty('--ink-t', textOn(ink));
  document.dispatchEvent(new CustomEvent('watching', { detail: name }));
  if (!name) return;
  show($('w-files'));
  let p = typists.get(name)?.d.path ?? lastEdit.get(name);
  for (let i = S.feed.length - 1; !p && i >= 0; i--) if (S.feed[i].kind === 'tool' && S.feed[i].from === name) p = toolPath(S.feed[i])[1];
  if (p) return load(p);
  seq++; openLines = [];
  $('tree').hidden = true; $('viewer').hidden = false; openPath = null; $('v-path').textContent = ''; $('v-by').textContent = '';
  $('code').replaceChildren(el('div', { className: 'blank' }, el('p', { textContent: `${name} has not opened a file yet. The next one it edits shows up here.` })));
}
$('v-follow').lastElementChild.onclick = () => watch(null);
export const watching = () => follow;
// "Edit some/path" -> [verb, known path or undefined, raw rest]. Overprint 1.0 only sends the text, so the path is looked up.
export function toolPath(ev) {
  const m = /^(\S+)\s+(.*)$/.exec(ev.text);
  if (m && ev.path) return [m[1], S.files.includes(ev.path) ? ev.path : undefined, m[2]];
  return m ? [m[1], S.files.find(f => m[2] === f || m[2].replaceAll('\\', '/').endsWith('/' + f)), m[2]] : [ev.text];
}
// A name tag in the tree for a few seconds.
function tag(path, by, color) {
  const mark = { by, color: safeInk(color) };
  recent.set(path, mark);
  setTimeout(() => { if (recent.get(path) === mark) { recent.delete(path); if (!$('tree').hidden) filesView(); } }, 8000);
  if (!$('tree').hidden) filesView();
}
export function fileChanged(m) {
  if (m.by) lastEdit.set(m.by, m.path);
  tag(m.path, m.by ?? '', m.color);
  if (m.path === openPath) load(m.path, m);
  else if (follow && m.by === follow && !m.deleted) load(m.path, m);
}
export function followTool(ev) {
  if (follow !== ev.from) return;
  const [verb, p] = toolPath(ev);
  if (p && p !== openPath && /edit|write|read/i.test(verb)) load(p);
}
export function resetWork() { open.clear(); drafts.clear(); recent.clear(); lastEdit.clear(); typists.clear(); $('tasks').replaceChildren(); closeFile(); show($('w-tasks')); }
