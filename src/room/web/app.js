// Overprint room UI. Talks only to this computer's Overprint (same origin).
import { $, el, icon, api, attempt, ask, busy, choice, copy, cursor, dialog, keyed, rich, safeInk, store, badge, themeSwitch, toast } from './ui.js';
import { tasksView, filesView, fileChanged, typeFile, typeEnd, typeStopped, followTool, toolPath, pick, watch, watching, resetWork } from './work.js';
import { addAgent, agentSettings, connections, kindLabel, roomSettings, setupState, loadClis, readyClis } from './setup.js';
import { jobList, setJobs, working } from './jobs.js';
import { addStarters, openWizard, wizardDone } from './wizard.js';

let S = null;
for (const box of document.querySelectorAll('.theme')) themeSwitch(box);

// ---------------- home ----------------
const folders = { create: '', join: '' };
const tab = choice([$('t-create'), $('t-join')], 'aria-selected', b => { $('f-create').hidden = b.id !== 't-create'; $('f-join').hidden = b.id !== 't-join'; $('h-err').textContent = ''; });
const baseName = p => p.split(/[\\/]/).filter(Boolean).pop() || p;
function folderButtons() {
  for (const b of document.querySelectorAll('.folder')) {
    const v = folders[b.dataset.for];
    b.replaceChildren(icon('folder'), v ? el('span', {}, el('b', { textContent: baseName(v) }), el('span', { className: 'path', textContent: v })) : el('span', { textContent: b.dataset.for === 'create' ? 'Choose a folder' : 'A new folder in Overprint, in your home folder' }));
    b.title = v;
  }
}
for (const b of document.querySelectorAll('.folder')) b.onclick = async () => {
  b.disabled = true;
  const r = await attempt(api('pickFolder'));
  b.disabled = false;
  if (r?.folder) { folders[b.dataset.for] = r.folder; $('h-err').textContent = ''; folderButtons(); }
};
async function enter(e, action) {
  e.preventDefault();
  const f = e.target, name = $('h-name').value.trim(), fail = (text, at) => { $('h-err').textContent = text; at?.focus(); };
  $('h-err').textContent = '';
  if (!name) return fail('Type your name first, so friends know it is you.', $('h-name'));
  if (action === 'create' && !folders.create) return fail('Choose the project folder first.', f.querySelector('.folder'));
  if (action === 'join' && !f.link.value.trim()) return fail('Paste the invite link first.', f.link);
  store.set('name', name);
  const body = action === 'create' ? { name, folder: folders.create, room: f.room.value.trim() || baseName(folders.create) } : { name, folder: folders.join, link: f.link.value.trim() };
  await busy(f.querySelector('.primary'), action === 'create' ? 'Starting…' : 'Joining…', async () => { try { await api(action, body); f.reset(); fresh = true; } catch (x) { fail(x.message); } });
}
$('f-create').onsubmit = e => enter(e, 'create');
$('f-join').onsubmit = e => enter(e, 'join');
$('h-rejoin').onclick = e => busy(e.currentTarget, 'Opening…', () => attempt(api('rejoin')));
$('h-setup').onclick = () => connections();
let fresh = false; // a room was just entered from the form
const wizard = () => { $('entry-in').hidden = true; openWizard(S.me.name); };
$('h-wizard').onclick = wizard;
document.addEventListener('wizard', () => { $('entry-in').hidden = false; ready(); $('t-create').focus(); });
async function ready() {
  await loadClis();
  const r = readyClis().map(c => c.label), p = S?.providers?.map(x => x.name) ?? [], all = [...r, ...p];
  $('h-ready').textContent = all.length ? `Ready here: ${all.join(', ')}.` : 'No agents are set up on this computer yet.';
}
document.addEventListener('clis', () => { if (!$('home').hidden) ready(); });
function home() {
  const first = $('home').hidden;
  fresh = false;
  $('home').hidden = false; $('room').hidden = true; document.title = 'Overprint';
  if (!$('h-name').value) $('h-name').value = S.me.name || store.get('name') || '';
  $('h-last').hidden = !S.last;
  if (S.last) { $('h-last-name').textContent = S.last.name || 'Your last room'; $('h-last-folder').textContent = S.last.folder; }
  folderButtons();
  if (first) ready();
  if (first && !wizardDone() && (working() || (!S.last && !S.providers.length))) wizard();
}
// The app opens invite links as #join=<link>.
async function invited() {
  const m = /^#join=(.+)$/.exec(location.hash);
  if (!m || !S) return;
  history.replaceState(null, '', location.pathname);
  let link; try { link = decodeURIComponent(m[1]); } catch { return; }
  if (S.room && S.room.invite === link) return;
  if (S.room && !await leave('Leave this room to join the new one?')) return;
  tab($('t-join')); $('f-join').link.value = link;
  ($('h-name').value ? $('f-join').querySelector('.primary') : $('h-name')).focus();
}
addEventListener('hashchange', invited);

// ---------------- rail ----------------
$('r-more').append(icon('gear')); $('r-invite').append(icon('link'), 'Copy invite link');
$('r-setup').append(icon('plug'), 'Agents and models'); $('r-leave').append(icon('leave'), 'Leave room');
$('r-more').onclick = () => roomSettings(leave);
// The room gets a web address that works from anywhere. The first invite sets it up; friends need only the link.
const doorway = j => j.id === 'tailscale' || j.id === 'door';
$('r-invite').onclick = async () => {
  const r = await busy($('r-invite'), 'One moment…', () => attempt(api('invite')));
  if (r && !r.anywhere) openFirst(r.link); else if (r && await copy(r.link)) invite(r);
};
function openFirst(wifi) {
  let asking = false;
  dialog('Open your room to friends', d => {
    const only = el('button', { type: 'button', className: 'link', textContent: 'Copy a link that only works on this Wi-Fi', onclick: async () => { d.close(); if (await copy(wifi)) invite({ link: wifi }); } });
    const draw = async () => {
      only.hidden = working(doorway);
      if (asking || working(doorway)) return;
      asking = true;
      const r = await api('invite', { check: true }).catch(() => null);
      if (r?.anywhere && d.isConnected) { d.close(); invite(r, false); }
      asking = false;
    };
    document.addEventListener('jobs', draw);
    d.addEventListener('close', () => document.removeEventListener('jobs', draw));
    only.hidden = working(doorway);
    return [el('p', { textContent: 'Overprint gives your room a web address through Tailscale, which is free. If a page asks you to log in or allow it, do that. You do this once, and your friends need only the link. If you already use Tailscale, nothing about it changes.' }), jobList(doorway),
      el('p', { className: 'help', textContent: 'The address is public and has a random name. Only people with your invite link can enter.' }), only];
  });
}
function invite(r, copied = true) {
  dialog(copied ? 'Invite link copied' : 'Your room is open to friends', d => [
    el('p', { textContent: `${copied ? 'Send it' : 'Send the invite link'} to your friend. They open Overprint, click Join a room and paste it. ${r.anywhere ? 'It works from anywhere while your Overprint is open.' : 'It only works for friends on the same Wi-Fi as you.'}` }),
    el('p', { className: 'help', textContent: 'Anyone who has the invite link can change the files and talk to your agents.' }),
    el('div', { className: 'd-row' }, S.room.hosted && el('button', { type: 'button', className: 'quiet', textContent: 'New invite link', onclick: () => { d.close(); newLink(); } }),
      copied ? el('button', { type: 'button', className: 'primary', textContent: 'Done', onclick: () => d.close() })
      : el('button', { type: 'button', className: 'primary', textContent: 'Copy invite link', onclick: async () => { d.close(); await copy(r.link, 'Copied.'); } }))], 'narrow');
}
async function newLink() {
  if (!await ask('Make a new invite link?', 'The old link stops working, and everyone else leaves the room until you send them the new one. Files they already have stay on their computers.', 'Make a new link', true)) return;
  const r = await attempt(api('newLink'));
  if (r && await copy(r.link)) invite(r);
}
$('r-setup').onclick = () => connections();
$('r-leave').onclick = () => leave();
async function leave(title = 'Leave this room?') {
  const others = S.peers.length > 1;
  const text = S.room.hosted && others ? 'You host this room, so it closes for everyone until you open it again. Your files stay in the folder.' : 'Your files stay in the folder.';
  if (!await ask(title, text, 'Leave room')) return false;
  return !!await attempt(api('leave'));
}
function agentRow(a) {
  const working = a.status === 'working', watchIt = () => watch(a.watched ? null : a.name);
  const about = [a.cli === 'api' ? a.model : kindLabel(a.cli), a.cli !== 'api' && a.model].filter(Boolean).join(', ');
  return el('li', { className: `agent-row${working ? ' working' : ''}${a.watched ? ' watched' : ''}` },
    el('button', { type: 'button', className: 'agent-main', title: a.status === 'stopped' ? `${a.name} is stopped. Write to it or give it a task to go on.` : a.watched ? `Stop watching ${a.name}` : `Watch what ${a.name} edits`, 'aria-pressed': String(a.watched), onclick: watchIt }, badge(a.name, a.color, true),
      el('span', {}, el('span', { className: 'nm' }, el('span', { className: 'n', textContent: a.name }), working && cursor(a.color)), el('span', { className: 'doing' }, a.lead && el('span', { className: 'lead', textContent: 'Lead' }), working ? a.doing || 'Thinking' : a.status === 'stopped' ? 'Stopped' : about))),
    a.mine && working && el('button', { type: 'button', className: 'icon halt', 'aria-label': `Stop ${a.name}`, title: 'Stop', onclick: () => attempt(api('stopAgent', { id: a.id })) }, icon('stop')),
    a.mine && el('button', { type: 'button', className: 'icon', 'aria-label': `${a.name} settings`, title: 'Settings', onclick: () => agentSettings(a) }, icon('gear')));
}
function railView() {
  const mine = new Set(S.mine.map(a => a.id));
  $('r-name').textContent = S.room.name || 'Connecting…'; $('r-name').title = S.room.name || '';
  const people = S.peers.map(p => ({ id: p.id, name: p.name, color: p.color, me: p.id === S.me.id,
    agents: S.agents.filter(a => a.peerId === p.id).map(a => ({ ...a, claims: undefined, mine: mine.has(a.id), lead: S.board?.lead === a.id, watched: watching() === a.name })) }));
  people.sort((a, b) => b.me - a.me);
  keyed($('people'), people, p => p.id, p => el('section', { className: 'person', ink: safeInk(p.color) },
    el('h2', {}, badge(p.name, p.color), el('span', { textContent: p.name }), p.me && el('span', { className: 'you', textContent: 'you' })),
    p.agents.length ? el('ul', {}, ...p.agents.map(agentRow)) : null,
    p.me && el('button', { type: 'button', className: 'add', onclick: () => addAgent() }, el('span', { className: 'who agent' }, icon('plus')), 'Add agent')));
}
document.addEventListener('watching', () => S?.room && railView());

// ---------------- feed ----------------
const time = at => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const steps = new Map(); // agent -> its open group of steps, until it speaks
let lastWho = null;
const TEAM = { room_status: 'Checked the room', add_tasks: 'Added tasks', take_task: 'Took a task', assign_task: 'Handed over a task', finish_task: 'Finished a task', review_task: 'Reviewed a task', send_message: 'Sent a message' };
function stepLine(ev) {
  const team = /^(?:mcp__overprint__)?([a-z]+_[a-z]+)\b\s*(#\d+)?/.exec(ev.text);
  if (team && Object.hasOwn(TEAM, team[1])) return el('li', { textContent: [TEAM[team[1]], team[2]].filter(Boolean).join(' ') });
  const [verb, path, rest] = toolPath(ev);
  return el('li', {}, `${verb} `, path ? el('button', { type: 'button', className: 'path', textContent: path, onclick: () => pick(path) }) : el('span', { className: 'path', textContent: rest ?? '' }));
}
function evNode(ev) {
  if (ev.kind === 'tool') {
    let g = steps.get(ev.from);
    if (!g?.isConnected) {
      g = el('li', { className: 'steps' }, el('details', {}, el('summary', {}, badge(ev.from, ev.color, true), el('span')), el('ol')));
      g.n = 0; steps.set(ev.from, g);
    }
    const line = stepLine(ev);
    g.querySelector('ol').append(line); g.n++;
    if (g.n > 200) g.querySelector('ol').firstChild.remove();
    g.querySelector('summary > span:last-child').textContent = `${ev.from}: ${line.textContent}${g.n > 1 ? ` (${g.n} steps)` : ''}`;
    lastWho = null;
    return g;
  }
  steps.delete(ev.from);
  if (ev.kind === 'note') { lastWho = null; return el('li', { className: 'note', textContent: ev.text }); }
  if (ev.kind === 'error') { lastWho = null; return el('li', { className: 'fault' }, el('b', { textContent: `${ev.from} hit a problem` }), el('span', { textContent: ev.text })); }
  const agent = ev.fromKind === 'agent', key = ev.fromKind + ev.from, more = lastWho === key;
  lastWho = key;
  return el('li', { className: `msg${more ? ' more' : ''}${agent ? '' : ' said'}`, ink: safeInk(ev.color) }, more ? el('span') : badge(ev.from, ev.color, agent),
    el('div', {}, more ? null : el('div', { className: 'msg-head' }, el('b', { textContent: ev.from }), ev.to?.length && agent ? el('span', { textContent: `to ${ev.to.join(', ')}` }) : null, el('time', { textContent: time(ev.at) })),
      agent ? rich(ev.text) : el('div', { className: 'md' }, el('p', { textContent: ev.text }))));
}
const feed = $('feed'), atEnd = () => feed.scrollHeight - feed.scrollTop - feed.clientHeight < 60;
const toEnd = () => { feed.scrollTop = feed.scrollHeight; $('jump').hidden = true; };
function addEv(ev) {
  const stick = atEnd(), seen = drop(ev.agentId), n = evNode(ev);
  feed.querySelector('.welcome')?.remove();
  if (n.parentNode !== feed) { if (!seen) n.classList.add('new'); feed.insertBefore(n, feed.querySelector(':scope > .live')); }
  while (feed.children.length > 400) feed.firstChild.remove();
  if (stick) toEnd(); else if (ev.kind !== 'tool') $('jump').hidden = false;
}
feed.onscroll = () => { if (atEnd()) $('jump').hidden = true; };
$('jump').onclick = toEnd;
function renderFeed() {
  steps.clear(); lastWho = null; feed.replaceChildren();
  for (const ev of S.feed) { const n = evNode(ev); if (n.parentNode !== feed) feed.append(n); }
  for (const d of live.values()) feed.append(d.node);
  welcome(); toEnd();
}

// ---------------- live typing ----------------
// What each agent is typing now. The finished message or file replaces it. Text arrives a few times a second and is
// let out evenly, so it reads as typing.
const live = new Map(), still = matchMedia('(prefers-reduced-motion: reduce)');
let ticking = 0;
function typing(m) {
  const a = S.agents.find(x => x.id === m.agentId), was = live.get(m.agentId);
  if (!a) return;
  if (was && m.at && was.next === m.at) { was.text += m.text; was.next += m.text.length; } else {
    const d = { a, path: m.path, old: m.old, text: (m.at ? '…' : '') + m.text, next: m.at + m.text.length, shown: 0 };
    d.more = !m.path && lastWho === `agent${a.name}`;
    d.node = el('li', { className: `msg live${d.more ? ' more' : ''}`, ink: safeInk(a.color) }, d.more ? el('span') : badge(a.name, a.color, true), el('div'));
    const stick = atEnd();
    was ? was.node.replaceWith(d.node) : feed.append(d.node);
    feed.querySelector('.welcome')?.remove();
    live.set(a.id, d); draw(d);
    if (stick) toEnd();
  }
  const d = live.get(a.id);
  if (d.path) typeFile(a, d);
  ticking ||= setTimeout(tick, 0);
}
function tick() {
  ticking = 0;
  const stick = atEnd();
  for (const d of live.values()) if (d.shown < d.text.length) {
    d.shown = still.matches ? d.text.length : d.shown + Math.max(2, Math.ceil((d.text.length - d.shown) / 5));
    draw(d);
    if (d.shown < d.text.length) ticking ||= setTimeout(tick, 33);
  }
  if (stick) toEnd();
}
function draw(d) {
  const { a, node, path } = d, text = d.text.slice(0, d.shown), cur = cursor(a.color);
  const head = d.more ? [] : [el('div', { className: 'msg-head' }, el('b', { textContent: a.name }), el('span', { textContent: path ? 'is writing' : 'is typing' }))];
  if (path) {
    // The last few lines are enough here; a click opens the whole file and follows along.
    const code = el('code', { textContent: text.split('\n').slice(-6).join('\n') });
    code.append(cur);
    if (node.slip) return node.slip.replaceChildren(code);
    node.slip = el('pre', {}, code);
    return node.lastChild.replaceChildren(...head, el('button', { type: 'button', className: 'slip', title: `Watch ${a.name}`, onclick: () => watch(a.name) }, el('span', { className: 'path', textContent: path }), node.slip));
  }
  const body = rich(text);
  let at = body.lastElementChild ?? body;
  if (at.matches('ul, ol')) at = at.lastElementChild; else if (at.matches('pre')) at = at.firstElementChild;
  at.append(cur);
  node.lastChild.replaceChildren(...head, body);
}
// Returns whether there was a draft. over: the turn ended, so nothing more is coming for a file either.
function drop(id, over = false) {
  const d = live.get(id);
  if (!d) return false;
  live.delete(id); d.node.remove();
  if (d.path) typeEnd(d.a.name, over);
  return true;
}

// First run in a room: the two things worth doing, until someone speaks.
function welcome() {
  const quiet = !S.feed.some(e => e.kind !== 'note');
  const old = feed.querySelector('.welcome');
  if (!quiet) return old?.remove();
  const n = el('li', { className: 'welcome' }, el('h2', { textContent: S.agents.length ? 'Tell the team what to build' : 'Start by adding an agent' }), el('p', { textContent: S.agents.length ? 'One agent leads, splits the work and the others pick up the parts.' : 'Two or more can split work and check each other.' }),
    el('div', {}, el('button', { type: 'button', className: S.agents.length ? '' : 'primary', onclick: () => addAgent() }, S.agents.length ? 'Add another agent' : 'Add an agent'), el('button', { type: 'button', onclick: () => $('r-invite').click() }, 'Invite a friend')));
  old ? old.replaceWith(n) : feed.append(n);
}

// ---------------- composer ----------------
let mode = 'team';
const setMode = choice([$('m-team'), $('m-chat')], 'aria-checked', b => { mode = b.id === 'm-team' ? 'team' : 'chat'; composer(); $('say-text').focus(); });
function composer() {
  const none = !S.agents.length, off = !S.room.connected;
  $('say-text').placeholder = mode === 'team' ? 'What should the team build?' : 'Say something. Use @name to ask one agent.';
  const help = off ? 'Waiting for the connection' : mode === 'team' ? (none ? 'Add an agent first' : S.agents.length === 1 ? 'Add a second agent to split work' : '') : '';
  $('say-help').textContent = help; $('say-help').hidden = !help;
  $('say-go').disabled = off || (mode === 'team' && none);
}
const box = $('say-text');
const grow = () => { box.style.height = 'auto'; box.style.height = `${Math.min(box.scrollHeight, 220)}px`; };
$('say').onsubmit = async e => {
  e.preventDefault();
  const text = box.value.trim();
  if (!text || $('say-go').disabled) return;
  box.value = ''; grow(); toEnd();
  try { await api(mode === 'team' && !toOne(text) ? 'job' : 'say', { text }); } catch (x) { if (!box.value) { box.value = text; grow(); } toast(x.message, true); }
};
// Text that starts with a name is for that agent, not a job to split.
const toOne = text => { const n = /^@([\w-]+)/.exec(text)?.[1].toLowerCase(); return !!n && (n === 'all' || S.agents.some(a => a.name.toLowerCase() === n)); };
const menu = $('mention');
let at = 0;
const names = () => [...new Set([...S.agents.map(a => a.name), ...(S.agents.length > 1 ? ['all'] : []), ...S.peers.map(p => p.name).filter(n => n !== S.me.name && !/\s/.test(n))])];
function mentions() {
  const m = /(?:^|\s)@([\w-]*)$/.exec(box.value.slice(0, box.selectionStart)), hits = m ? names().filter(n => n.toLowerCase().startsWith(m[1].toLowerCase())).slice(0, 8) : [];
  at = Math.max(0, Math.min(at, hits.length - 1)); menu.hidden = !hits.length;
  menu.replaceChildren(...hits.map((n, i) => el('li', { id: `mn-${i}`, role: 'option', 'aria-selected': String(i === at), textContent: n === 'all' ? 'all agents' : n, 'data-name': n, onmousedown: e => { e.preventDefault(); put(n); } })));
  menu.children[at]?.scrollIntoView({ block: 'nearest' });
  if (hits.length) box.setAttribute('aria-activedescendant', `mn-${at}`); else box.removeAttribute('aria-activedescendant');
}
function put(n) {
  const i = box.selectionStart, head = box.value.slice(0, i).replace(/@[\w-]*$/, `@${n} `);
  box.value = head + box.value.slice(i); box.selectionStart = box.selectionEnd = head.length; menu.hidden = true;
  if (mode === 'team' && toOne(box.value)) setMode($('m-chat'));
}
box.oninput = () => { at = 0; grow(); mentions(); };
box.onblur = () => { menu.hidden = true; };
box.onkeydown = e => {
  if (e.isComposing) return; // an IME is still choosing characters
  if (!menu.hidden) {
    const n = menu.children.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; return mentions(); }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return put(menu.children[at].dataset.name); }
    if (e.key === 'Escape') { e.preventDefault(); menu.hidden = true; return; }
  }
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('say').requestSubmit(); }
};

// ---------------- layout ----------------
const split = $('split'), room = $('room');
// What the rail, the gaps and a readable conversation need stays free; the rail is narrower in a small window (app.css).
const setWork = px => { const w = Math.round(Math.max(320, Math.min(px, innerWidth - (innerWidth <= 1080 ? 536 : 636)))); room.style.setProperty('--work', `${w}px`); store.set('work', w); split.setAttribute('aria-valuenow', w); };
split.onpointerdown = e => { split.setPointerCapture(e.pointerId); split.onpointermove = m => setWork(innerWidth - 15 - m.clientX); };
split.onpointerup = split.onpointercancel = () => { split.onpointermove = null; };
split.onkeydown = e => { const d = { ArrowLeft: 24, ArrowRight: -24 }[e.key]; if (d) { e.preventDefault(); setWork(document.querySelector('.work').offsetWidth + d); } };
if (Number(store.get('work'))) setWork(Number(store.get('work')));
addEventListener('resize', () => { if (room.style.getPropertyValue('--work')) setWork(parseInt(room.style.getPropertyValue('--work'))); });

function banner() {
  const b = $('banner'), R = S.room;
  if (!b.firstChild) b.append(el('p'), jobList(doorway));
  b.hidden = R.connected; b.lastChild.hidden = R.hosted || !working(doorway) && R.reachable;
  b.firstChild.textContent = R.denied ? `Could not join: ${R.denied}. Ask your friend for a new link, or leave this room.` : R.hosted ? 'Opening the room…'
    : !R.reachable ? 'This room is on Tailscale, a free private network. Overprint connects this computer to it. Log in when it asks you to.'
    : `Looking for your friend’s computer. Your edits are safe here and sync when it is back.${R.tailscale ? ' Is this your first time together? Then your friend has to share their computer with you in Tailscale.' : ''}`;
}
document.addEventListener('jobs', () => S?.room && banner());
function roomView() {
  $('home').hidden = true; room.hidden = false; document.title = `${S.room.name || 'Room'} - Overprint`;
  banner(); railView(); tasksView(S); filesView(S); composer(); welcome();
}

// ---------------- live connection to this computer's Overprint ----------------
function connect() {
  const ws = new WebSocket(`ws://${location.host}/ws`);
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.t === 'setup') return setJobs(m.jobs);
    if (m.t === 'state') {
      const was = S, key = s => s?.room && `${s.room.id}|${s.room.folder}`; // not the invite: its address can change
      S = m; S.providers ??= []; S.board ??= { lead: null, tasks: [] }; setupState(S); setJobs(S.setup);
      if (!S.room) { if (was?.room) for (const d of document.querySelectorAll('dialog')) d.close(); home(); return invited(); }
      const moved = key(was) !== key(S);
      if (moved) { live.clear(); filesView(S); resetWork(); }
      roomView();
      if (fresh && S.room.connected) { fresh = false; addStarters(S); }
      if (moved || was.feed.at(-1)?.id !== S.feed.at(-1)?.id || was.feed.length !== S.feed.length) renderFeed();
      return invited();
    }
    if (!S?.room) return;
    if (m.t === 'feed') { S.feed.push(m.ev); if (S.feed.length > 300) S.feed.shift(); addEv(m.ev); if (m.ev.kind === 'tool') followTool(m.ev); }
    else if (m.t === 'presence') { S.peers = m.peers; S.agents = m.agents; if (m.maxHops !== undefined) S.room.maxHops = m.maxHops; for (const id of [...live.keys()]) if (S.agents.find(a => a.id === id)?.status !== 'working') drop(id, true); typeStopped(S.agents); railView(); tasksView(S); composer(); welcome(); }
    else if (m.t === 'live') typing(m);
    else if (m.t === 'board') { S.board = m.board; tasksView(S); railView(); }
    else if (m.t === 'files') { S.files = m.paths; filesView(S); }
    else if (m.t === 'file') fileChanged(m);
  };
  ws.onclose = () => setTimeout(connect, 1000);
}
connect();
