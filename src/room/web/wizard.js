// First run: pick what this computer needs, then watch it being installed. Nobody has to open a terminal.
import { $, el, api, attempt, busy, store } from './ui.js';
import { loadClis, readyClis, connections } from './setup.js';
import { allJobs, jobList, working } from './jobs.js';

const box = $('wizard');
let view = null; // the second screen, while it is open
export const wizardDone = () => store.get('setup') === 'done';
const finish = () => { store.set('setup', 'done'); view = null; box.hidden = true; box.replaceChildren(); document.dispatchEvent(new CustomEvent('wizard')); };

// ---- 1. what do you want? ----
export async function openWizard(me) {
  box.hidden = false; view = null;
  if (working()) return progress();
  box.replaceChildren(el('h2', { textContent: 'Set up this computer' }), el('p', { className: 'help', role: 'status', textContent: 'Looking at what you already have…' }));
  const [clis, n] = await Promise.all([loadClis(), api('needs').then(r => r.needs, () => null)]);
  const sources = [
    ...[['claude', 'Works with your Claude account'], ['codex', 'Works with your ChatGPT account']].map(([id, text]) => ({ id, text, c: clis.find(c => c.cli === id) })).filter(s => s.c && (s.c.installed || s.c.canInstall))
      .map(s => ({ ...s, name: s.c.label, state: s.c.ready ? 'Ready' : s.c.installed ? 'Needs a login' : 'Not installed yet', on: s.c.installed })),
    n && (n.ollama.installed || n.ollama.canInstall) && { id: 'local', name: 'A free model on this computer', text: n.model.ready ? n.model.from : `No account. ${n.model.from}, a ${n.model.gb} GB download`, state: n.model.ready ? 'Ready' : 'Not installed yet', on: n.model.ready },
  ].filter(Boolean);
  if (!sources.some(s => s.on) && sources[0]) sources[0].on = true;
  const picks = sources.map(s => {
    const input = el('input', { type: 'checkbox', checked: !!s.on, onchange: label });
    return { ...s, input, node: el('label', { className: 'need' }, input, el('span', {}, el('b', { textContent: s.name }), el('span', { className: 'help', textContent: s.text })), el('span', { className: s.state === 'Ready' ? 'state ok' : 'state', textContent: s.state })) };
  });
  const name = el('input', { maxLength: 32, autocomplete: 'nickname', spellcheck: false, value: me || store.get('name') || '' });
  const go = el('button', { className: 'primary wide' });
  function label() { go.textContent = picks.some(p => p.input.checked && p.state !== 'Ready') ? 'Set everything up' : 'Continue'; }
  label();
  box.replaceChildren(el('h2', { textContent: 'Set up this computer' }), el('p', { textContent: 'Pick what you want. Overprint downloads and installs it for you.' }),
    el('form', { onsubmit: async e => {
      e.preventDefault();
      if (name.value.trim()) { store.set('name', name.value.trim()); $('h-name').value = name.value.trim(); }
      const want = picks.filter(p => p.input.checked).map(p => p.id);
      store.set('starters', JSON.stringify(want));
      const r = await busy(go, 'Starting…', () => attempt(api('setup', { want })));
      if (r) r.jobs.length ? progress() : finish();
    } }, el('label', { className: 'field' }, 'Your name', name),
      el('fieldset', {}, el('legend', { textContent: 'Who builds with you?' }), ...picks.map(p => p.node), el('button', { type: 'button', className: 'link', textContent: 'I have an API key', onclick: () => connections({ add: true }) })),
      go, el('button', { type: 'button', className: 'quiet', textContent: 'Not now', onclick: finish })));
  (name.value ? go : name).focus();
}

// ---- 2. watch it happen ----
function progress() {
  view = { title: el('h2', { tabIndex: -1 }), text: el('p', { role: 'status' }), list: jobList(), go: el('button', { type: 'button', className: 'primary wide', onclick: finish }) };
  box.replaceChildren(...Object.values(view)); headline(); view.title.focus();
}
function headline() {
  if (!view) return;
  const left = working(), bad = allJobs().filter(j => j.state === 'failed').length;
  view.title.textContent = left ? 'Setting up…' : bad ? `${bad} ${bad === 1 ? 'step' : 'steps'} did not finish` : 'Everything is ready';
  view.text.textContent = left ? 'You can start now. This keeps going in the background.' : bad ? 'You can try the rest again here, or later under Agents and models.' : 'Next: start a room, or join one.';
  view.go.textContent = left ? 'Start now' : 'Go to rooms';
}
document.addEventListener('jobs', headline);

// The agents picked here join each new room by themselves, with limited access until their owner changes it.
export async function addStarters(state) {
  let want = []; try { want = JSON.parse(store.get('starters') ?? '[]'); } catch {}
  if (!want.length || state.mine.length) return;
  const ready = readyClis();
  for (const { cli, name } of state.kinds) if (want.includes(cli) && ready.some(c => c.cli === cli)) await attempt(api('addAgent', { name, cli, numbered: true }));
  const n = want.includes('local') && (await api('needs').catch(() => ({}))).needs, p = n?.model.ready && state.providers.find(x => x.baseUrl === n.model.url);
  if (p) await attempt(api('addAgent', { name: 'Local', numbered: true, cli: 'api', providerId: p.id, model: n.model.name }));
}
