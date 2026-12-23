// The steps that install and connect things on this computer. This computer's Overprint does them (src/room/setup.ts),
// so they go on when a screen closes or the page reloads; here they are only drawn.
import { el, icon, api, attempt, sentence, toast } from './ui.js';

let jobs = [];
const lists = new Set(), MARK = { done: 'check', failed: 'close' };
const active = j => j.state === 'waiting' || j.state === 'busy';
export const allJobs = () => jobs;
export const working = (pick = () => true) => jobs.some(j => pick(j) && active(j));

export function setJobs(next = []) {
  if (JSON.stringify(next) === JSON.stringify(jobs)) return; // every state message carries the list; only news counts
  const was = working();
  jobs = next;
  for (const l of lists) l.isConnected || !l.shown ? l.draw() : lists.delete(l);
  document.dispatchEvent(new CustomEvent('jobs'));
  if (!was || working()) return;
  document.dispatchEvent(new CustomEvent('clis')); // what this computer has is different now
  const bad = jobs.filter(j => j.state === 'failed');
  if (![...lists].some(l => l.checkVisibility())) toast(bad.length ? `Not finished: ${bad.map(j => j.title).join(', ')}. Open Agents and models.` : 'Setup is finished.', !!bad.length);
}
const help = j => j.state === 'busy' && j.page ? 'Finish in your browser.' : j.state === 'waiting' ? '' : sentence(j.line);
const row = j => el('li', { className: `install ${j.state}` }, el('span', { className: 'mark' }, MARK[j.state] && icon(MARK[j.state])),
  el('span', { className: 'install-text' }, el('b', { textContent: j.title }), el('span', { className: 'help', textContent: help(j) }), j.raw && el('details', { className: 'help' }, el('summary', { textContent: 'Details' }), j.raw)),
  j.state === 'busy' && j.page && el('a', { className: 'btn', href: j.page, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open the page' }),
  active(j) && el('button', { type: 'button', className: 'quiet', textContent: 'Skip', onclick: () => attempt(api('skipSetup', { id: j.id })) }),
  j.state === 'failed' && el('button', { type: 'button', textContent: 'Try again', onclick: () => attempt(api('retrySetup', { id: j.id })) }));
// A list that keeps itself up to date while it is on the page. A row is only built again when its step moves on, so
// progress does not take the focus off a button.
export function jobList(pick = () => true) {
  const list = el('ol', { className: 'jobs' });
  list.draw = () => {
    list.shown ||= list.isConnected;
    const mine = jobs.filter(pick);
    mine.forEach((j, i) => {
      const old = list.children[i], sig = [j.id, j.title, j.state, j.page].join('|');
      if (old?.sig === sig) return void (old.querySelector('.help').textContent = help(j));
      const n = Object.assign(row(j), { sig });
      old ? old.replaceWith(n) : list.append(n);
    });
    while (list.children.length > mine.length) list.lastChild.remove();
    list.hidden = !mine.length;
  };
  lists.add(list); list.draw();
  return list;
}
