// What an agent is typing right now: chat text, or the contents of a file. Shown to the room while it happens and
// never stored; the finished message or the synced file replaces it.
import { sanitize } from '../shared.ts';
import { okPath } from './paths.ts';

// path: a file it is writing. old: the text in that file it is replacing.
export type Draft = { text: string; path?: string; old?: string };
// One Read per block of output. It is only called when something is about to be sent, so parsing keeps up with long files.
export type Read = () => Draft | null;
export type OnLive = (read: Read) => void;
export type LiveMsg = { t: 'live'; agentId: string; at: number; text: string; path?: string; old?: string }; // at 0 starts a new draft
export const LIVE_MAX = 4000;

// A string field of JSON that is still being written; `closed` once its end has arrived.
function field(json: string, keys: string): { v: string; closed: boolean } | null {
  const m = new RegExp(`"(?:${keys})"\\s*:\\s*"([^"\\\\]*(?:\\\\[^][^"\\\\]*)*)("?)`).exec(json);
  if (!m) return null;
  for (const s of [m[1], m[1].slice(0, m[1].lastIndexOf('\\'))]) try { return { v: JSON.parse(`"${s}"`), closed: !!m[2] }; } catch {} // cut inside \u00e9
  return null;
}
// What a half-written tool call shows. Only file edits and room messages: commands and other arguments stay private.
export function draftOf(tool: string, json: string): Draft | null {
  if (/(^|__)send_message$/.test(tool)) { const t = field(json, 'text'); return t && { text: t.v }; }
  const edit = /^(Edit|edit_file)$/.test(tool);
  if (!edit && !/^(Write|write_file)$/.test(tool)) return null;
  const path = field(json, 'file_path|path'), text = field(json, edit ? 'new_string|new_text' : 'content'), old = edit ? field(json, 'old_string|old_text') : null;
  if (!path?.closed || (edit && !text)) return null; // the file must be known before any of its text leaves this computer
  return { path: path.v, text: text?.v ?? '', ...(old?.closed ? { old: old.v } : {}) };
}

// `claude --include-partial-messages`: one Read per content block. Subagents work out of sight, as in the feed.
export function claudeLive(on: OnLive) {
  let b: { buf: string; read: Read } | undefined;
  return (j: any) => {
    if (j?.type !== 'stream_event' || j.parent_tool_use_id) return;
    const e = j.event, c = e?.content_block, more = e?.delta?.text ?? e?.delta?.partial_json;
    if (e?.type === 'content_block_start') {
      const own = { buf: '', read: (): Draft | null => c?.type === 'text' ? { text: own.buf.trimStart() } : c?.type === 'tool_use' ? draftOf(String(c.name), own.buf) : null };
      b = own;
    } else if (b && e?.type === 'content_block_delta' && typeof more === 'string' && more) { b.buf += more; on(b.read); }
  };
}

// Sends what is new in the current draft, a few times a second. `folder` (with its separator) is stripped from paths; files the room never
// shares (.env, keys, settings, and what `shares` refuses: files in .gitignore) are not shown.
export function liveSender(send: (m: LiveMsg) => void, agentId: string, folder: string, ms = 100, shares: (path: string) => boolean | Promise<boolean> = () => true) {
  let cur: Read | undefined, sent = 0, open = false, may: boolean | undefined, timer: NodeJS.Timeout | undefined;
  const flush = () => {
    clearTimeout(timer); timer = undefined;
    const d = cur?.();
    if (!d) return;
    const rel = d.path === undefined ? undefined : okPath(d.path.startsWith(folder) ? d.path.slice(folder.length) : d.path);
    if (rel === null) return;
    if (rel && may === undefined) { // asked once per draft; until the answer is there, nothing is sent
      const own = cur, a = shares(rel);
      may = a === true;
      if (typeof a === 'object') void a.then(yes => { if (yes && cur === own) { may = true; flush(); } });
    }
    if (rel && !may) return;
    const text = sanitize(d.text, Infinity);
    if (!open && (text || rel)) {
      open = true;
      send({ t: 'live', agentId, at: 0, text: text.slice(0, LIVE_MAX), ...(rel ? { path: rel } : {}), ...(d.old && d.old.length <= LIVE_MAX ? { old: sanitize(d.old, LIVE_MAX) } : {}) });
      sent = Math.min(text.length, LIVE_MAX);
    }
    for (; sent < text.length; sent += LIVE_MAX) send({ t: 'live', agentId, at: sent, text: text.slice(sent, sent + LIVE_MAX) });
    sent = text.length;
  };
  return {
    on(read: Read) {
      if (read !== cur) { flush(); cur = read; sent = 0; open = false; may = undefined; }
      timer ??= setTimeout(flush, ms);
    },
    end() { flush(); cur = undefined; },
  };
}
