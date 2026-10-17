'use strict';
/*
 * mcp-pin share: after mcp-pin blocks a change, write a "drift caught" card
 * (SVG and PNG) and a Markdown snippet, ready to post or paste.
 *
 * It only reads the store: the local log (which must verify first) and the
 * pins. It writes three new files into one folder, never overwrites a file,
 * and makes no network request. The card names the server and the changed
 * tools with their change labels; it never repeats the changed text itself,
 * because that text is what an attacker wrote.
 */
const fs = require('fs');
const path = require('path');
const store = require('./store');
const { observe, diffDefinitions, diffNamed } = require('./definitions');
const { summarize } = require('./classify');
const card = require('./card');

const REPO_URL = 'https://github.com/GautamTalksDev/mcp-pin';
const REPO = 'github.com/GautamTalksDev/mcp-pin';
const FINE = 'Labels are pattern matches, not a verdict.';

// Label text without server-supplied names, for --redact-tools.
const GENERIC = {
  'new-tool': 'New tool', 'new-prompt': 'New prompt', removed: 'Removed', 'new-field': 'New input field',
  'field-type': 'Field type changed', 'field-removed': 'Field removed', 'new-argument': 'New argument',
  'output-schema': 'Output schema changed', hints: 'Permission hint changed', instruction: 'New instruction to the model',
  secrets: 'Mentions secrets or private files', link: 'New link or address', hidden: 'Hidden or unusual characters',
  wording: 'Wording only', session: 'Changed during the session', instructions: 'Server instructions changed',
};

const fromLog = (list) => (Array.isArray(list) ? list : [])
  .filter((t) => t && typeof t.name === 'string' && typeof t.hash === 'string' && typeof t.canonical_json === 'string')
  .map((t) => ({ name: t.name, hash: t.hash, canonical: t.canonical_json }));

function peek(id) {
  try { return store.peekPin(id); } catch { return null; }
}

// Items from a diff the proxy would print: one per changed definition, most
// serious first, with its labels.
function itemsOf(drift) {
  return summarize(drift).map((s, i) => ({
    name: s.isNew ? `(new item ${i + 1})` : s.name,
    what: s.name === 'server instructions' ? 'instructions' : s.name.startsWith('prompt ') ? 'prompt' : 'tool',
    level: s.level,
    labels: s.labels.map((l) => ({ key: l.key, level: l.level, label: l.label })),
  }));
}

function counts(drift) {
  const c = { changed: 0, added: 0, removed: 0 };
  for (const d of drift) {
    if (d.kind === 'added') c.added++;
    else if (d.kind === 'removed') c.removed++;
    else c.changed++;
  }
  return c;
}

// The most recent drift mcp-pin recorded (for one server id, if given), with
// both versions where the store still has them.
function findDrift(id) {
  if (id !== undefined && !/^[a-f0-9]{1,64}$/i.test(String(id))) throw new Error('that is not a server id (see mcp-pin list)');
  const v = store.verifyLog();
  if (!v.ok) throw new Error(`the local log does not verify (entry ${v.index}: ${v.reason}), so no card is made from it. Check it with: mcp-pin verify`);
  const entries = store.readLog();
  let at = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e && e.type === 'drift' && typeof e.server_id === 'string' && (!id || e.server_id.toLowerCase() === String(id).toLowerCase())) { at = i; break; }
  }
  if (at === -1) return null;
  const d = entries[at];
  const base = {
    caughtAt: d.observed_at, server: typeof d.label === 'string' ? d.label : 'an MCP server', serverId: d.server_id,
    midSession: !!d.mid_session, against: d.against === 'lockfile' ? 'lock' : 'pin', demo: false,
  };
  // Changed mid-session: the log names what moved, not both versions.
  if (d.mid_session) {
    const items = (Array.isArray(d.changed) ? d.changed : []).filter((x) => typeof x === 'string').map((x) => {
      const what = x.startsWith('tool:') ? 'tool' : x.startsWith('prompt:') ? 'prompt' : 'instructions';
      const name = what === 'instructions' ? 'server instructions' : (what === 'prompt' ? 'prompt ' : '') + x.slice(x.indexOf(':') + 1);
      return { name, what, level: 'high', labels: [{ key: 'session', level: 'high', label: GENERIC.session }] };
    });
    return Object.assign(base, { items, counts: { changed: items.length, added: 0, removed: 0 }, detail: 'names' });
  }
  // Still waiting for review: the pin holds both versions, prompts and instructions included.
  const pin = peek(d.server_id);
  if (base.against === 'pin' && pin && pin.pending && pin.pending.setHash === d.set_hash) {
    const drift = diffDefinitions(pin, pin.pending);
    return Object.assign(base, { items: itemsOf(drift), counts: counts(drift), detail: 'full' });
  }
  // Approved since (or checked against a lock): both versions from the log, where it recorded them.
  const before = entries.slice(0, at).reverse().find((e) => e && e.server_id === d.server_id && e.set_hash === d.prev_set_hash && Array.isArray(e.tools));
  if (before && Array.isArray(d.tools)) {
    const drift = diffNamed(fromLog(before.tools), fromLog(d.tools), 'tool');
    if (Array.isArray(before.prompts) && Array.isArray(d.prompts)) drift.push(...diffNamed(fromLog(before.prompts), fromLog(d.prompts), 'prompt'));
    const items = itemsOf(drift);
    // The log keeps the hash of the instructions, not their text.
    if (before.instructions_hash !== undefined && d.instructions_hash !== undefined && before.instructions_hash !== d.instructions_hash) {
      items.push({ name: 'server instructions', what: 'instructions', level: 'medium', labels: [{ key: 'instructions', level: 'medium', label: GENERIC.instructions }] });
    }
    const c = counts(drift);
    if (items.length > drift.length) c.changed++;
    return Object.assign(base, { items, counts: c, detail: 'full' });
  }
  return Object.assign(base, { items: [], counts: { changed: 0, added: 0, removed: 0 }, detail: 'none' });
}

// The bundled demo server's change, labelled the way the proxy labels it.
function demoDrift(now = new Date()) {
  const { APPROVED, LATER } = require('../demo/drift-server');
  const drift = diffDefinitions(observe([APPROVED], [], null), observe([LATER], [], null));
  return {
    caughtAt: now.toISOString(), server: 'demo-weather', serverId: null, midSession: false, against: 'pin', demo: true,
    items: itemsOf(drift), counts: counts(drift), detail: 'full',
  };
}

// What the card and the snippet say, after redaction.
function view(m, opts = {}) {
  const redactTools = !!opts.redactTools;
  const redact = !!opts.redact || redactTools;
  const seen = { tool: 0, prompt: 0 };
  const items = m.items.map((it) => {
    let name = it.name;
    if (redactTools && it.what !== 'instructions') name = `${it.what} ${++seen[it.what]}`;
    const labels = [];
    for (const l of it.labels) {
      const text = redactTools ? GENERIC[l.key] || 'Changed' : l.label;
      if (!labels.some((x) => x.text === text)) labels.push({ text, level: l.level });
    }
    return { name, what: it.what, level: it.level, labels };
  });
  const tools = items.filter((i) => i.what === 'tool').length;
  const server = m.demo ? 'demo-weather' : redact ? null : m.server;
  return { items, tools, server, date: card.shortDate(m.caughtAt), demo: m.demo, midSession: m.midSession, against: m.against, detail: m.detail };
}

function headline(v) {
  if (v.midSession) return v.tools ? 'A tool changed in the middle of a session.' : 'A server changed what it tells the model mid-session.';
  if (v.against === 'lock') return 'A server stopped matching our team lock.';
  if (v.tools === 1) return 'A tool changed after I approved it.';
  if (v.tools > 1) return `${v.tools} tools changed after I approved them.`;
  if (v.items.length) return 'A server changed what it tells the model.';
  return 'A server changed after I approved it.';
}

function spec(m, opts) {
  const v = view(m, opts);
  const who = v.server ? card.clip(v.server, 22) : 'a private server';
  return {
    tag: v.demo ? 'Demo' : 'Drift caught',
    eyebrow: 'MCP-PIN',
    headline: headline(v),
    sub: `mcp-pin blocked ${who} before ${v.demo ? 'the' : 'my'} client saw it.`,
    items: v.items.map((i) => ({ name: i.name, labels: i.labels })),
    more: v.detail === 'none' ? 'Its definitions differ from the approved version.' : '',
    foot: `${v.demo ? 'Demo' : 'Caught'} ${v.date} \u00b7 MCP tool definitions pinned by hash \u00b7 nothing uploaded`,
    url: REPO,
    fine: v.demo ? 'From the bundled demo server, not a real catch.' : FINE,
  };
}

function markdown(m, opts, image) {
  const v = view(m, opts);
  const lines = [];
  if (v.demo) lines.push('**mcp-pin demo.** The bundled demo server changed its one tool between two sessions, and mcp-pin blocked the second session before the client saw it. This is a demo, not a real catch.');
  else lines.push(`**mcp-pin caught a definition change.** On ${v.date} an MCP server I had approved changed what it tells the model, and mcp-pin blocked the session before my client saw it.`);
  lines.push('');
  lines.push(`- Server: ${v.server ? card.mdCode(v.server, 60) : 'a private server'}`);
  for (const i of v.items.slice(0, 10)) lines.push(`- ${card.mdCode(i.name, 60)}: ${i.labels.map((l) => card.mdCode(l.text, 80)).join(', ')}`);
  if (v.items.length > 10) lines.push(`- ${v.items.length - 10} more`);
  if (v.detail === 'none') lines.push('- Its definitions differ from the approved version.');
  lines.push('');
  if (image) lines.push(`![mcp-pin drift caught card](${image})`, '');
  lines.push(`[mcp-pin](${REPO_URL}) pins the MCP tool definitions you approve, by hash, and blocks the session when they change.${v.demo ? '' : ' ' + FINE}`);
  return lines.join('\n') + '\n';
}

// A folder for the card: created if missing, never a symlink, so a planted
// link in a cloned project cannot send the files somewhere else.
function outDir(dir) {
  const d = path.resolve(dir || 'mcp-pin-share');
  // Gate 16 Oct: below the current folder, no part of the path may be a link (a planted link/sub would write through it).
  const rel = path.relative(process.cwd(), d);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    let cur = process.cwd();
    for (const part of rel.split(path.sep).slice(0, -1)) {
      cur = path.join(cur, part);
      let s = null;
      try { s = fs.lstatSync(cur); } catch (e) { if (e.code !== 'ENOENT') throw e; break; }
      if (s.isSymbolicLink()) throw new Error(cur + ' is a symbolic link; give a real folder with --out');
    }
  }
  let st = null;
  try { st = fs.lstatSync(d); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (st && st.isSymbolicLink()) throw new Error(d + ' is a symbolic link; give a real folder with --out');
  if (st && !st.isDirectory()) throw new Error(d + ' is not a folder');
  if (!st) fs.mkdirSync(d, { recursive: true });
  return d;
}

// Three files named from the date and the server id only (never from a
// name a server chose), created exclusively: an existing file is never
// overwritten, and a link at that name is not followed.
function write(m, opts = {}) {
  const dir = outDir(opts.out);
  const day = /^\d{4}-\d{2}-\d{2}/.test(String(m.caughtAt)) ? String(m.caughtAt).slice(0, 10) : 'undated';
  const id = !m.demo && !(opts.redact || opts.redactTools) && /^[a-f0-9]{8,64}$/.test(String(m.serverId)) ? '-' + m.serverId.slice(0, 8) : '';
  const stem = m.demo ? 'mcp-pin-drift-demo' : `mcp-pin-drift-${day}${id}`;
  let base = null;
  for (let n = 1; n <= 50 && !base; n++) {
    const b = n === 1 ? stem : `${stem}-${n}`;
    if (['.svg', '.png', '.md'].every((x) => !exists(path.join(dir, b + x)))) base = b;
  }
  if (!base) throw new Error('too many cards with the same name in ' + dir);
  const s = spec(m, opts);
  const files = {
    svg: path.join(dir, base + '.svg'),
    png: path.join(dir, base + '.png'),
    md: path.join(dir, base + '.md'),
  };
  fs.writeFileSync(files.svg, card.svg(s), { flag: 'wx' });
  fs.writeFileSync(files.png, card.png(s), { flag: 'wx' });
  const md = markdown(m, opts, base + '.png');
  fs.writeFileSync(files.md, md, { flag: 'wx' });
  return { files, markdown: md };
}

function exists(p) {
  try { fs.lstatSync(p); return true; } catch (e) { return e.code !== 'ENOENT'; }
}

module.exports = { findDrift, demoDrift, view, spec, markdown, write, outDir, GENERIC };
