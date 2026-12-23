// First run: pick what this computer needs, then install all of it. Nobody has to open a terminal.
// The work goes on when the person leaves this screen, so a long model download never holds them up.
import { $, el, icon, api, attempt, choice, sentence, store, toast } from './ui.js';
import { loadClis, readyClis, setQueue, connections } from './setup.js';

const LOCAL = 'http://127.0.0.1:11434/v1', LINK = /https:\/\/[^\s"'<>]+/;
const box = $('wizard');
let need = null, jobs = [], running = false, waiting = null, now = null, view = null; // now(): the latest state of the app
export const wizardDone = () => store.get('setup') === 'done';
const finish = () => { store.set('setup', 'done'); box.hidden = true; box.replaceChildren(); document.dispatchEvent(new CustomEvent('wizard')); };

// ---- 1. what do you want? ----
export async function openWizard(current) {
  now = current; box.hidden = false; view = null;
  if (running) return draw();
  box.replaceChildren(el('h2', { textContent: 'Set up this computer' }), el('p', { className: 'help', role: 'status', textContent: 'Looking at what you already have…' }));
  const [clis, n] = await Promise.all([loadClis(), api('needs').then(r => r.needs, () => null)]);
  need = n;
  const ready = c => c?.installed && c.loggedIn !== false, find = id => clis.find(c => c.cli === id);
  const sources = [
    ...[['claude', 'Claude Code', 'Works with your Claude account'], ['codex', 'Codex', 'Works with your ChatGPT account']].map(([id, name, text]) => ({ id, name, text, c: find(id) })).filter(s => s.c && (s.c.installed || s.c.canInstall))
      .map(s => ({ ...s, state: ready(s.c) ? 'Ready' : s.c.installed ? 'Needs a login' : 'Not installed yet', on: s.c.installed })),
    n && (n.ollama.installed || n.ollama.canInstall) && { id: 'local', name: 'A free model on this computer', text: n.model.ready ? n.model.from : `No account. ${n.model.from}, a ${n.model.gb} GB download`, state: n.model.ready ? 'Ready' : 'Not installed yet', on: n.model.ready },
  ].filter(Boolean);
  if (!sources.some(s => s.on) && sources[0]) sources[0].on = true;
  const picks = sources.map(s => {
    const input = el('input', { type: 'checkbox', checked: !!s.on, onchange: label });
    return { ...s, input, node: el('label', { className: 'need' }, input, el('span', {}, el('b', { textContent: s.name }), el('span', { className: 'help', textContent: s.text })), el('span', { className: s.state === 'Ready' ? 'state ok' : 'state', textContent: s.state })) };
  });
  const same = el('button', { type: 'button', role: 'radio', textContent: 'On my Wi-Fi' }), far = el('button', { type: 'button', role: 'radio', textContent: 'In other places' }), where = el('p', { className: 'help' });
  let away = !!n?.tailscale.connected;
  const setWhere = choice([same, far], 'aria-checked', b => { away = b === far; where.textContent = !away ? 'Nothing to install.' : n?.tailscale.connected ? 'Tailscale is connected. Your friends need it too.' : 'Installs Tailscale, a free private network. Your friends need it too.'; label(); });
  const name = el('input', { maxLength: 32, autocomplete: 'nickname', spellcheck: false, value: now().me.name || store.get('name') || '' });
  const go = el('button', { className: 'primary wide' });
  const plan = () => {
    const on = id => picks.find(p => p.id === id)?.input.checked, list = [];
    for (const p of picks) if (p.c && on(p.id)) {
      if (!p.c.installed) list.push({ cli: p.id, what: 'install', title: `Install ${p.name}`, busy: 'Downloading' });
      if (!ready(p.c)) list.push({ cli: p.id, what: 'login', title: `Log in to ${p.name}`, busy: 'Finish in your browser' });
    }
    if (away && !n?.tailscale.connected) list.push({ cli: 'tailscale', what: 'install', title: n?.tailscale.installed ? 'Connect to Tailscale' : 'Install Tailscale', busy: 'Opening Tailscale' });
    if (on('local') && !n.model.ready) {
      if (!n.ollama.running) list.push({ cli: 'ollama', what: 'install', title: n.ollama.installed ? 'Start Ollama' : 'Install Ollama', busy: 'Starting' });
      list.push({ cli: 'model', what: 'install', title: `Download ${n.model.from}`, busy: 'Asking for the model' });
    }
    return list;
  };
  function label() { go.textContent = plan().length ? 'Set everything up' : 'Continue'; }
  setWhere(away ? far : same); label();
  box.replaceChildren(el('h2', { textContent: 'Set up this computer' }), el('p', { textContent: 'Pick what you want. Overprint downloads and installs it for you.' }),
    el('form', { onsubmit: e => {
      e.preventDefault();
      if (name.value.trim()) { store.set('name', name.value.trim()); $('h-name').value = name.value.trim(); }
      store.set('starters', JSON.stringify(picks.filter(p => p.input.checked).map(p => p.id)));
      jobs = plan().map(j => ({ ...j, state: 'waiting', line: '', page: '' }));
      if (jobs.length) work(); else { if (picks.find(p => p.id === 'local')?.input.checked) attempt(keepModel()); finish(); }
    } }, el('label', { className: 'field' }, 'Your name', name),
      el('fieldset', {}, el('legend', { textContent: 'Who builds with you?' }), ...picks.map(p => p.node), el('button', { type: 'button', className: 'link', textContent: 'I have an API key', onclick: () => connections({ add: true }) })),
      el('fieldset', {}, el('legend', { textContent: 'Where are your friends?' }), el('div', { className: 'seg', role: 'radiogroup', 'aria-label': 'Where are your friends?' }, same, far), where),
      go, el('button', { type: 'button', className: 'quiet', textContent: 'Not now', onclick: finish })));
  (name.value ? go : name).focus();
}

// ---- 2. do it, one step at a time ----
// What a program printed, as a problem and what to do about it. The original stays under Details.
const PLAIN = [
  [/resolve host|ENOTFOUND|EAI_AGAIN|unreachable|fetch failed|offline/i, 'No internet connection. Connect, then try again.'],
  [/ENOSPC|no space left/i, 'This computer has no space left. Free some, then try again.'],
  [/EACCES|EPERM|permission denied/i, 'This computer did not allow the installation. Ask the person who manages it.'],
];
const MARK = { waiting: null, busy: null, done: 'check', failed: 'close' };
function draw() {
  if (box.hidden) return;
  const left = jobs.filter(j => j.state === 'waiting' || j.state === 'busy').length, bad = jobs.filter(j => j.state === 'failed').length;
  const row = j => el('li', { className: `install ${j.state}` }, el('span', { className: 'mark' }, MARK[j.state] && icon(MARK[j.state])),
    el('span', { className: 'install-text' }, el('b', { textContent: j.title }), j.line && j.state !== 'waiting' && el('span', { className: 'help', textContent: j.state === 'busy' && j.page ? 'Finish in your browser.' : j.line }),
      j.state === 'failed' && j.raw && el('details', { className: 'help' }, el('summary', { textContent: 'Details' }), j.raw)),
    j.state === 'busy' && j.page && el('a', { className: 'btn', href: j.page, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open the page' }),
    j.state === 'busy' && el('button', { type: 'button', className: 'quiet', textContent: 'Skip', onclick: () => { j.skip = true; attempt(api('cancelSetup')); } }),
    j.state === 'failed' && el('button', { type: 'button', textContent: 'Try again', onclick: () => { j.state = 'waiting'; j.skip = false; work(); } }));
  if (!view) {
    view = { title: el('h2', { tabIndex: -1 }), text: el('p', { role: 'status' }), list: el('ol', { className: 'jobs' }), go: el('button', { type: 'button', className: 'primary wide', onclick: finish }) };
    box.replaceChildren(...Object.values(view)); view.title.focus();
  }
  view.title.textContent = left ? 'Setting up…' : bad ? `${bad} ${bad === 1 ? 'step' : 'steps'} did not finish` : 'Everything is ready';
  view.text.textContent = left ? 'You can start now. This keeps going in the background.' : bad ? 'You can try the rest again here, or later under Agents and models.' : 'Next: start a room, or join one.';
  view.go.textContent = left ? 'Start now' : 'Go to rooms';
  view.list.replaceChildren(...jobs.map(row));
}
// The server reports each step through `setup` messages; true means this screen took the message.
setQueue(m => {
  if (!waiting || m.cli !== waiting.cli) return false;
  if (m.line) { waiting.line = m.line; waiting.page = LINK.exec(m.line)?.[0] ?? waiting.page; draw(); }
  if (m.done) waiting.end(m);
  return true;
});
async function step(j) {
  j.state = 'busy'; j.line = j.busy; j.page = j.raw = '';
  draw();
  const r = await new Promise(end => { waiting = Object.assign(j, { end }); api('setupCli', { cli: j.cli, what: j.what }).catch(e => end({ ok: false, error: e.message })); });
  waiting = null;
  if (r.ok && j.cli === 'model') await keepModel().catch(e => { r.ok = false; r.error = e.message; });
  j.state = r.ok ? 'done' : 'failed'; j.line = r.ok ? '' : j.skip ? 'Skipped.' : sentence(r.error || 'That did not finish');
  const plain = !r.ok && !j.skip && PLAIN.find(([re]) => re.test(r.error))?.[1];
  if (plain) { j.raw = j.line; j.line = plain; }
}
async function work() {
  if (running) return draw();
  running = true;
  for (let j; (j = jobs.find(x => x.state === 'waiting')); draw()) {
    // A login or a model needs the program from the step before it.
    const before = jobs.find(x => x.state === 'failed' && x.what === 'install' && (x.cli === j.cli ? j.what === 'login' : x.cli === 'ollama' && j.cli === 'model'));
    if (before) { j.state = 'failed'; j.line = `${before.title} first.`; } else await step(j);
  }
  running = false;
  await loadClis();
  document.dispatchEvent(new CustomEvent('clis'));
  if (box.hidden) { const bad = jobs.filter(j => j.state === 'failed'); toast(bad.length ? `Not finished: ${bad.map(j => j.title.toLowerCase()).join(', ')}. Open Agents and models.` : 'Setup is finished.', !!bad.length); }
}
async function keepModel() {
  if (!now().providers.some(p => p.baseUrl === LOCAL)) await api('saveProvider', { name: 'On this computer', style: 'openai', baseUrl: LOCAL });
}

// The agents picked here join each new room by themselves, with limited access until their owner changes it.
export async function addStarters(state) {
  let want = []; try { want = JSON.parse(store.get('starters') ?? '[]'); } catch {}
  if (!want.length || state.mine.length) return;
  const clis = readyClis();
  for (const [id, name] of [['claude', 'Claude'], ['codex', 'Codex']]) if (want.includes(id) && clis.some(c => c.cli === id)) await attempt(api('addAgent', { name, cli: id, numbered: true }));
  const p = state.providers.find(x => x.baseUrl === LOCAL);
  if (want.includes('local') && p) {
    need ??= (await api('needs').catch(() => ({}))).needs;
    if (need?.model.ready || jobs.some(j => j.cli === 'model' && j.state === 'done')) await attempt(api('addAgent', { name: 'Local', numbered: true, cli: 'api', providerId: p.id, model: need.model.name }));
  }
}
