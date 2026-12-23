// Dialogs: add or change an agent, set up CLIs and API connections, room settings.
import { $, el, icon, badge, api, attempt, ask, busy, copy, dialog, toast, sentence, CLI } from './ui.js';

let S = null, clis = null;
export const setupState = s => { S = s; };
export const readyClis = () => (clis ?? []).filter(c => c.installed && c.loggedIn !== false);
export async function loadClis() { try { clis = (await api('clis')).clis; } catch { clis ??= []; } return clis; }
const field = (label, input, help) => el('label', { className: 'field' }, label, input, help && el('span', { className: 'help', textContent: help }));
const option = (value, text) => el('option', { value, textContent: text });

// A select plus "Other…", which reveals a text box for an exact id.
function modelPicker(models, cur, def) {
  // Hundreds of models (OpenRouter and the like): type to filter instead of scrolling a menu.
  if (models.length > 30 && !def) {
    const list = el('datalist', { id: 'model-list' }, ...models.map(m => option(m.id, m.label))), box = el('input', { value: cur ?? '', placeholder: `Type to search ${models.length} models`, spellcheck: false, autocomplete: 'off' });
    box.setAttribute('list', 'model-list');
    return { nodes: [box, list], select: box, value: () => box.value.trim() };
  }
  const s = el('select', { name: 'model' }), other = el('input', { 'aria-label': 'Exact model name', placeholder: 'Exact model name', spellcheck: false, hidden: true });
  const known = models.map(m => m.id);
  s.append(...(def || (models.length && !cur) ? [option('', def || 'Choose a model')] : []), ...models.map(m => option(m.id, m.label)), option('\0', 'Other…'));
  if (cur && !known.includes(cur)) { s.value = '\0'; other.value = cur; other.hidden = false; } else if (cur) s.value = cur;
  if (!def && !models.length) { s.value = '\0'; other.hidden = false; }
  s.onchange = () => { other.hidden = s.value !== '\0'; if (!other.hidden) other.focus(); s.dispatchEvent(new CustomEvent('picked')); };
  return { nodes: [s, other], select: s, value: () => (s.value === '\0' ? other.value.trim() : s.value) };
}
function accessBox(cli, on) {
  const box = el('input', { type: 'checkbox', checked: on });
  const base = { codex: 'Off: it can only run commands inside the project folder, with no internet.', custom: 'This command runs exactly as you typed it, with whatever access it gives itself.' }[cli] ?? 'Off: it can edit project files but cannot run commands or tests.';
  const warn = el('span', { className: 'warn', hidden: !on, textContent: 'It will run any command on this computer without asking. Anyone in the room can ask it to. Only use this with people you trust.' });
  box.onchange = () => { warn.hidden = !box.checked; };
  return { node: cli === 'custom' ? el('p', { className: 'help', textContent: base }) : el('label', { className: 'check' }, box, el('span', {}, el('b', { textContent: 'Full access to my computer' }), el('span', { className: 'help', textContent: base }), warn)), value: () => cli !== 'custom' && box.checked };
}
// Model, effort and access controls for one kind of agent.
async function options(src, cur = {}) {
  if (src.cli === 'api') {
    const p = S.providers.find(x => x.id === src.providerId);
    let models = [], problem = '';
    try { models = (await api('providerModels', { id: src.providerId })).models.map(m => ({ id: m, label: m })); } catch (e) { problem = e.message; }
    const m = modelPicker(models, cur.model), acc = accessBox('api', !!cur.fullAccess);
    return { nodes: [el('div', { className: 'field' }, 'Model', ...m.nodes, el('span', { className: problem ? 'help warn' : 'help', textContent: problem || (models.length ? `From ${p?.name}. Pick one that supports tools.` : `${p?.name} did not list any models. Type the name.`) })), acc.node],
      value: () => ({ model: m.value(), effort: '', fullAccess: acc.value() }) };
  }
  const acc = accessBox(src.cli, !!cur.fullAccess);
  if (src.cli !== 'claude' && src.cli !== 'codex') return { nodes: [acc.node], value: () => ({ fullAccess: acc.value() }) };
  const all = await fetch('/api/models').then(r => r.json()).catch(() => ({})), c = all[src.cli] ?? { models: [], efforts: [] };
  const m = modelPicker(c.models.filter(x => !x.hidden || x.id === cur.model), cur.model, c.configModel ? `Default (${c.configModel})` : 'Default'), e = el('select');
  const efforts = keep => {
    const hit = c.models.find(x => x.id === m.value()), list = hit?.efforts?.length ? hit.efforts : c.efforts;
    e.replaceChildren(option('', 'Default'), ...list.map(x => option(x, x[0].toUpperCase() + x.slice(1)))); e.value = list.includes(keep) ? keep : '';
  };
  efforts(cur.effort); m.select.addEventListener('picked', () => efforts(e.value));
  return { nodes: [el('div', { className: 'pair' }, el('div', { className: 'field' }, 'Model', ...m.nodes), field('Effort', e)),
    c.configModelMissing && el('p', { className: 'help warn', textContent: `Your Codex default, ${c.configModel}, is not on your account's model list. Pick a model if it does not work.` }), acc.node].filter(Boolean),
    value: () => ({ model: m.value(), effort: e.value, fullAccess: acc.value() }) };
}
const freeName = base => { const used = S.agents.map(a => a.name.toLowerCase()); let n = base, i = 2; while (used.includes(n.toLowerCase())) n = base + i++; return n; };

export function addAgent(want) { // want: { cli, providerId } to have selected
  dialog('Add an agent', (d, body) => {
    const err = el('p', { className: 'error', role: 'alert' }), list = el('div', { className: 'sources', role: 'radiogroup', 'aria-label': 'Which agent' }), rest = el('div', { className: 'd-rest' });
    let src = null, opts = null, turn = 0;
    const name = el('input', { maxLength: 32, spellcheck: false }), cmd = el('input', { spellcheck: false, placeholder: 'mycli --file {promptfile}' });
    const go = el('button', { className: 'primary', textContent: 'Add agent', disabled: true });
    async function choose(s, btn) {
      const mine = ++turn;
      src = s; opts = null; go.disabled = true; err.textContent = '';
      for (const b of list.querySelectorAll('[role=radio]')) b.setAttribute('aria-checked', String(b === btn));
      name.value = freeName(s.name.replace(/[^A-Za-z0-9_-]/g, '') || 'Agent');
      rest.replaceChildren(el('p', { className: 'help', textContent: s.cli === 'api' ? 'Asking for its models…' : 'Loading…' }));
      const o = await options(s);
      if (mine !== turn) return;
      opts = o; go.disabled = false;
      rest.replaceChildren(...[field('Name', name, 'Friends and other agents use this name to talk to it.'), s.cli === 'custom' && field('Command', cmd, 'The prompt arrives on standard input. Or write {promptfile} for a file path, or {prompt} for the text.'), ...o.nodes].filter(Boolean));
    }
    const radio = (s, title, state) => { const b = el('button', { type: 'button', role: 'radio', 'aria-checked': 'false', onclick: () => choose(s, b) }, el('b', { textContent: title }), el('span', { textContent: state })); b.dataset.key = s.providerId ?? s.cli; return b; };
    async function draw() {
      list.replaceChildren(el('p', { className: 'help', textContent: 'Looking for agents on this computer…' }));
      const found = await loadClis(), main = found.filter(c => c.cli === 'claude' || c.cli === 'codex' || c.installed);
      const cliRow = c => c.installed && c.loggedIn !== false ? radio({ cli: c.cli, name: { claude: 'Claude', opencode: 'OpenCode' }[c.cli] ?? CLI[c.cli] ?? c.cli }, c.label, 'Ready')
        : el('button', { type: 'button', className: 'off', onclick: () => { d.close(); connections({ back: true }); } }, el('b', { textContent: c.label }), el('span', { textContent: c.installed ? 'Log in first' : 'Set up' }));
      list.replaceChildren(...main.map(cliRow), ...S.providers.map(p => radio({ cli: 'api', providerId: p.id, name: p.name }, p.name, 'API')),
        el('button', { type: 'button', className: 'off', onclick: () => { d.close(); connections({ back: true, add: true }); } }, el('b', { textContent: 'Another model' }), el('span', { textContent: 'API key or local' })),
        radio({ cli: 'custom', name: 'Agent' }, 'Custom command', 'Advanced'));
      const all = [...list.querySelectorAll('[role=radio]')], key = want?.providerId ?? want?.cli;
      (all.find(b => b.dataset.key === key) ?? all[0])?.click();
    }
    const form = el('form', { onsubmit: async e => {
      e.preventDefault();
      if (!opts) return;
      const v = opts.value();
      if (src.cli === 'api' && !v.model) return void (err.textContent = 'Pick a model first.');
      if (!/^[A-Za-z0-9_-]+$/.test(name.value)) { err.textContent = 'Use only letters, numbers, - and _ in the name.'; return name.focus(); }
      err.textContent = '';
      await busy(go, 'Adding…', async () => {
        try { await api('addAgent', { name: name.value, cli: src.cli, providerId: src.providerId, cmd: cmd.value, ...v }); d.close(); toast(`${name.value} joined the room.`); } catch (x) { err.textContent = x.message; }
      });
    } }, list, rest, err, el('div', { className: 'd-row' }, go));
    draw();
    return form;
  });
}

export function agentSettings(a) {
  dialog(a.name, d => {
    const box = el('div', { className: 'd-rest' }, el('p', { className: 'help', textContent: 'Loading…' })), err = el('p', { className: 'error', role: 'alert' });
    const lead = S.board?.lead === a.id, save = el('button', { type: 'button', className: 'primary', textContent: 'Save', disabled: true });
    options({ cli: a.cli, providerId: a.providerId ?? S.mine.find(m => m.id === a.id)?.providerId }, { ...a, fullAccess: S.access?.[a.id] }).then(o => {
      box.replaceChildren(...o.nodes, el('p', { className: 'help', textContent: 'Changes apply from its next turn.' }));
      save.disabled = false;
      save.onclick = () => busy(save, 'Saving…', async () => {
        const { fullAccess, model, effort } = o.value();
        try {
          if (model !== undefined && (model !== (a.model ?? '') || effort !== (a.effort ?? ''))) await api('setAgent', { id: a.id, model, effort });
          if (fullAccess !== !!S.access?.[a.id]) await api('setAgent', { id: a.id, fullAccess });
          d.close();
        } catch (e) { err.textContent = e.message; }
      });
    });
    return [box, err, el('div', { className: 'd-row split-row' },
      el('button', { type: 'button', className: 'quiet', textContent: 'Remove agent', onclick: async () => { if (await ask(`Remove ${a.name}?`, 'It stops working and its tasks go back on the list. Files it changed stay as they are.', 'Remove agent', true)) { await attempt(api('removeAgent', { id: a.id })); d.close(); } } }),
      el('button', { type: 'button', textContent: lead ? 'Stop leading' : 'Make it the lead', onclick: async () => { if (await attempt(api('setLead', { id: lead ? null : a.id }))) d.close(); } }), save)];
  }, '', badge(a.name, a.color, true));
}

// ---------------- agents and models ----------------
// One install or login runs at a time. Its state lives here, so closing the dialog does not lose it.
let running = null, step = '', last = '', page = '', onSetup = null, queue = null;
export const setQueue = f => { queue = f; }; // the first-run screen takes the messages of its own steps
export function setupMessage(m) {
  if (queue?.(m)) return;
  if (m.line) { last = m.line; if (step === 'login') page = /https:\/\/[^\s"'<>]+/.exec(m.line)?.[0] ?? page; }
  if (m.done) { running = null; page = ''; last = m.ok ? '' : sentence(m.error || 'That did not finish'); }
  if (onSetup) onSetup(m); else if (m.done) { const c = clis?.find(x => x.cli === m.cli)?.label ?? 'The agent'; toast(m.ok ? `${c} is ready.` : last, !m.ok); last = ''; loadClis().then(() => document.dispatchEvent(new CustomEvent('clis'))); }
}
const PRESET = [['OpenAI', 'openai', 'https://api.openai.com/v1'], ['Anthropic', 'anthropic', 'https://api.anthropic.com'], ['OpenRouter', 'openai', 'https://openrouter.ai/api/v1'], ['Something else', 'openai', '']];
export function connections({ add: addNow = false, back = false } = {}) { // back: opened from Add an agent, so return there when it worked
  const d = dialog('Agents and models', me => {
    const cliBox = el('ul', { className: 'rows' }), apiBox = el('ul', { className: 'rows' }), formBox = el('div');
    const line = el('div', { className: 'setup-line', role: 'status' });
    const drawLine = () => { line.hidden = !last && !page; line.replaceChildren(el('span', { textContent: last }), ...(page ? [el('a', { className: 'btn', href: page, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open the login page' })] : [])); };
    drawLine();
    onSetup = m => {
      drawLine();
      if (!m.done) return;
      const at = me.isConnected && back && m.ok; // after an install, stay here when Log in is the next step
      drawClis().then(() => { if (at && me.isConnected && readyClis().some(c => c.cli === m.cli)) { me.close(); addAgent({ cli: m.cli }); } });
    };
    const start = (c, what) => async () => {
      if (what === 'install' && !await ask(`Install ${c.label}?`, `Overprint will download and run the official ${c.label} installer on this computer.`, 'Install')) return;
      running = c.cli; step = what; page = ''; last = what === 'login' ? 'Finish logging in from your browser.' : 'Installing…';
      drawLine(); drawClis(clis);
      if (!await attempt(api('setupCli', { cli: c.cli, what }))) { running = null; last = ''; drawLine(); drawClis(clis); }
    };
    async function drawClis(have) {
      if (!have && !cliBox.firstChild) cliBox.replaceChildren(el('li', { className: 'help', textContent: 'Checking this computer…' }));
      const list = have ?? await loadClis();
      cliBox.replaceChildren(...list.filter(c => ['claude', 'codex'].includes(c.cli) || c.installed).map(c => el('li', {},
        el('span', {}, el('b', { textContent: c.label }), el('span', { className: 'help', textContent: !c.installed ? 'Not on this computer' : c.loggedIn === false ? 'Installed, not logged in' : `Ready${c.version ? `, ${c.version}` : ''}` })),
        running === c.cli ? el('button', { type: 'button', textContent: 'Cancel', onclick: () => attempt(api('cancelSetup')) })
          : !c.installed ? (c.canInstall ? el('button', { type: 'button', textContent: 'Install', disabled: !!running, onclick: start(c, 'install') }) : el('a', { className: 'btn', href: c.installUrl, target: '_blank', rel: 'noopener noreferrer', textContent: 'How to install' }))
          : c.loggedIn === false ? el('button', { type: 'button', textContent: 'Log in', disabled: !!running, onclick: start(c, 'login') }) : null)));
    }
    function drawApis() {
      apiBox.replaceChildren(...(S.providers.length ? S.providers.map(p => el('li', {}, el('span', {}, el('b', { textContent: p.name }), el('span', { className: 'help path', textContent: p.baseUrl })),
        el('span', { className: 'acts' }, el('button', { type: 'button', textContent: 'Change', onclick: () => form(p) }),
          el('button', { type: 'button', className: 'quiet', textContent: 'Remove', onclick: async () => { if (await ask(`Remove ${p.name}?`, 'Its key is deleted from this computer. Agents that use it stop working.', 'Remove', true)) { await attempt(api('removeProvider', { id: p.id })); setTimeout(drawApis, 50); } } })))) : [el('li', { className: 'help', textContent: 'None yet.' })]));
    }
    function form(p) {
      const name = el('input', { value: p?.name ?? '', maxLength: 40 }), url = el('input', { value: p?.baseUrl ?? '', spellcheck: false, placeholder: 'http://127.0.0.1:1234/v1' });
      const style = el('select', {}, option('openai', 'OpenAI style'), option('anthropic', 'Anthropic style')), key = el('input', { type: 'password', autocomplete: 'off', placeholder: p?.hasKey ? 'Saved. Leave empty to keep it.' : 'Leave empty for local models' });
      style.value = p?.style ?? 'openai';
      const msg = el('p', { className: 'help', role: 'status' }), val = () => ({ ...(p ? { id: p.id } : {}), name: name.value.trim(), baseUrl: url.value.trim(), style: style.value, ...(key.value ? { key: key.value } : {}) });
      const fill = ([n, s, u]) => { name.value = n === 'Something else' ? '' : n; style.value = s; url.value = u; (u ? key : url).focus(); };
      const quick = el('div', { className: 'quick' }, ...PRESET.map(x => el('button', { type: 'button', textContent: x[0], onclick: () => fill(x) })));
      if (!p) api('localModels').then(({ servers }) => quick.prepend(...servers.map(s => el('button', { type: 'button', textContent: `${s.name} on this computer`, onclick: () => { fill([s.name, 'openai', s.baseUrl]); msg.textContent = s.models.length ? `Found ${s.models.length} models.` : `${s.name} is running but has no models yet. Download one there first.`; } }))), () => {});
      const save = el('button', { className: 'primary', textContent: 'Save' });
      const test = el('button', { type: 'button', textContent: 'Test', onclick: () => busy(test, 'Testing…', async () => {
        msg.classList.remove('warn');
        try { const { models } = await api('providerModels', val()); msg.textContent = models.length ? `Works. ${models.length} models available.` : 'It answered, but listed no models.'; } catch (e) { msg.textContent = e.message; msg.classList.add('warn'); }
      }) });
      formBox.replaceChildren(el('form', { className: 'd-rest inset', onsubmit: async e => {
        e.preventDefault();
        await busy(save, 'Saving…', async () => { try { const { provider } = await api('saveProvider', val()); toast('Saved.'); setTimeout(() => { if (back) { me.close(); addAgent({ providerId: provider.id }); } else { formBox.replaceChildren(add); drawApis(); } }, 50); } catch (x) { msg.textContent = x.message; msg.classList.add('warn'); } });
      } }, !p && quick, el('div', { className: 'pair' }, field('Name', name), field('Works like', style)), field('Address', url), field('API key', key, S.vault === 'os' ? 'Encrypted on this computer. Never shared with the room.' : 'Encrypted with a key that is kept in a private file on this computer. Never shared with the room.'), msg,
        el('div', { className: 'd-row' }, el('button', { type: 'button', textContent: 'Cancel', onclick: () => formBox.replaceChildren(add) }), test, save)));
      formBox.scrollIntoView({ block: 'nearest' });
    }
    const add = el('button', { type: 'button', onclick: () => form() }, icon('plus'), 'Add a connection');
    formBox.append(add);
    drawClis(); drawApis();
    if (addNow) setTimeout(() => form(), 0);
    return [el('h3', { textContent: 'On this computer' }), cliBox, line, el('h3', { textContent: 'API keys and local models' }), apiBox, formBox];
  });
  d.addEventListener('close', () => { onSetup = null; if (!running) last = ''; document.dispatchEvent(new CustomEvent('clis')); });
}

const quote = (dir, os) => os === 'win32' ? `cd "${dir}"` : `cd '${dir.replaceAll("'", `'\\''`)}'`;
export function roomSettings(leave) {
  const R = S.room;
  dialog('Room settings', d => {
    const inf = el('input', { type: 'checkbox', checked: R.maxHops === null, disabled: !R.hosted }), n = el('input', { type: 'number', min: 0, max: 1000, value: R.maxHops ?? 4, disabled: !R.hosted || R.maxHops === null });
    const save = () => attempt(api('setMaxHops', { maxHops: inf.checked ? null : n.value === '' ? '' : Number(n.value) }), 'Saved.');
    inf.onchange = () => { n.disabled = inf.checked; save(); }; n.onchange = save;
    const run = S.run?.length ? [quote(R.folder, S.os), ...S.run].join(S.os === 'win32' ? '; ' : ' && ') : '';
    return [
      el('div', { className: 'field' }, 'Project folder', el('div', { className: 'with-btn' }, el('span', { className: 'path', textContent: R.folder }), el('button', { type: 'button', textContent: 'Open', onclick: () => attempt(api('openFolder')) }))),
      run && el('div', { className: 'field' }, 'Command that runs this project', el('div', { className: 'with-btn' }, el('code', { textContent: S.run.join(' && ') }), el('button', { type: 'button', textContent: 'Copy', onclick: () => copy(run, 'Copied.') }))),
      el('div', { className: 'field' }, 'Agent chat limit', el('div', { className: 'with-btn' }, n, el('label', { className: 'check' }, inf, 'No limit')),
        el('span', { className: 'help', textContent: R.hosted ? 'How many times agents can answer each other in chat before they wait for a person. Tasks are not affected.' : 'Only the host can change this.' })),
      el('div', { className: 'd-row split-row' }, el('button', { type: 'button', className: 'quiet', textContent: 'Leave room', onclick: () => { d.close(); leave(); } }))].filter(Boolean);
  });
}
