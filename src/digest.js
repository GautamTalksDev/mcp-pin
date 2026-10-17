'use strict';
/*
 * mcp-pin digest: a weekly summary, on this machine, of what mcp-pin did and
 * what moved in the public log for the servers you pin.
 *
 * Read-only: it reads the pins, the local log and (if there is one) the
 * project's mcp-pin.lock, and writes nothing, not even the store folder.
 * One network request, the same one mcp-pin lookup makes: a plain GET of the
 * public log summary, with no identifier and nothing about your servers. The
 * matching happens here. --offline skips it. When the request fails, the
 * digest says so and shows no public result, never "no changes".
 */
const fs = require('fs');
const path = require('path');
const store = require('./store');
const { visible } = require('./diff');
const { status, lastSeen, STALE_DAYS } = require('../crawler/badge');
const { shortDate } = require('./card');

const VERSION = require('../package.json').version;
const API = process.env.MCP_PIN_API || 'https://mcp-pin.gautamkhosla.com/api/servers.json';
const SITE = 'https://mcp-pin.gautamkhosla.com';
const DAY = 86400000;
const MAX_BODY = 8 * 1024 * 1024;

const name = (s, n = 48) => {
  const t = visible(String(s == null ? '' : s));
  return t.length > n ? t.slice(0, n - 3) + '...' : t;
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;

async function fetchPublic(fetchImpl, api, ua = 'mcp-pin-digest/' + VERSION) {
  // cleartext only to this machine (local testing)
  const local = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//i.test(api);
  if (/^http:\/\//i.test(api) && !local) throw new Error('MCP_PIN_API must be https');
  if (!/^https:\/\//i.test(api) && !local) return JSON.parse(fs.readFileSync(api, 'utf8'));
  const r = await fetchImpl(api, { headers: { 'user-agent': ua }, redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('the public log answered ' + r.status);
  const len = Number(r.headers && r.headers.get ? r.headers.get('content-length') : 0);
  if (len > MAX_BODY) throw new Error('the public summary is too large');
  if (!r.body || typeof r.body.getReader !== 'function') {
    const text = await r.text();
    if (Buffer.byteLength(text) > MAX_BODY) throw new Error('the public summary is too large');
    return JSON.parse(text);
  }
  const reader = r.body.getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > MAX_BODY) { try { await reader.cancel(); } catch {} throw new Error('the public summary is too large'); }
    parts.push(Buffer.from(value));
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

function readLockQuiet(file) {
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    return doc && doc.lockfileVersion === 1 && doc.servers && typeof doc.servers === 'object' ? doc : null;
  } catch { return null; }
}

async function digest({ days = 7, offline = false, lock = null, now = new Date(), fetchImpl = globalThis.fetch, api = API } = {}) {
  if (!(Number.isInteger(days) && days >= 1 && days <= 90)) throw new Error('--days must be a whole number from 1 to 90');
  const to = now.getTime();
  const from = to - days * DAY;
  const inWindow = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) && t >= from && t <= to; };
  const out = [];
  const say = (s = '') => out.push(s);

  say(`mcp-pin digest: ${shortDate(new Date(from).toISOString())} to ${shortDate(now.toISOString())} (last ${plural(days, 'day')})`);
  say('');

  // ---------------------------------------------------------------- this machine
  const pins = store.peekPins();
  const ids = Object.keys(pins);
  const waiting = ids.filter((k) => pins[k] && pins[k].pending);
  let entries = [];
  let chain;
  try {
    entries = store.readLog();
    chain = store.verifyLog();
  } catch (e) {
    chain = { ok: false, reason: e.message };
  }
  const recent = entries.filter((e) => e && inWindow(e.observed_at));
  const drifts = recent.filter((e) => e.type === 'drift');
  say('This machine');
  if (!ids.length) say('  No servers pinned yet. Put mcp-pin in front of one: npx -y mcp-pin -- <server command>');
  else say(`  ${plural(ids.length, 'server')} pinned` + (waiting.length ? `, ${waiting.length} waiting for review` : ', none waiting for review'));
  for (const k of waiting) say(`    ${name(pins[k].label || k)}: review with mcp-pin review ${k}`);
  say(`  Drift caught: ${drifts.length}` + (drifts.length ? '' : ' in this window'));
  for (const d of drifts.slice(-5)) {
    const how = d.mid_session ? 'changed mid-session' : d.against === 'lockfile' ? 'differed from the team lock' : 'changed since approval';
    say(`    ${name(d.label || d.server_id)} on ${shortDate(d.observed_at)}: ${how}, blocked`);
  }
  if (drifts.length > 5) say(`    and ${drifts.length - 5} more`);
  const approvals = recent.filter((e) => e.type === 'approve').length;
  const pinsNew = recent.filter((e) => e.type === 'pin').length;
  say(`  Approved changes: ${approvals}. New pins: ${pinsNew}.`);
  if (drifts.length) say('  Make a card to share a catch: mcp-pin share');
  if (!chain.exists && chain.ok) say('  Local log: none yet');
  else say(chain.ok ? `  Local log: ${plural(chain.count, 'entry', 'entries')}, chain intact` : `  Local log: does NOT verify (${name(chain.reason, 80)}). Run mcp-pin verify`);
  say('');

  // ---------------------------------------------------------------- public log
  say('Public log');
  if (offline) {
    say('  Not checked (--offline).');
  } else {
    let list = null;
    let why = null;
    try {
      list = await fetchPublic(fetchImpl, api);
      if (!Array.isArray(list)) { why = 'it was not in the expected format'; list = null; }
    } catch (e) {
      why = e && e.name === 'TimeoutError' ? 'the request timed out' : (e && e.message) || 'the request failed';
    }
    if (!list) {
      say(`  Could not read the public log summary (${name(why, 100)}).`);
      say('  Public changes are not shown, which is not the same as no changes.');
    } else {
      const servers = list.filter((s) => s && typeof s === 'object' && typeof s.name === 'string');
      const looks = servers.map(lastSeen).filter(Boolean).sort();
      const freshest = looks[looks.length - 1];
      say(/^https?:\/\//.test(api)
        ? `  Fetched ${api.replace(/^https?:\/\//, '')} (no identifier sent; matching happens here).`
        : `  Read the public log summary from ${name(api, 80)}.`);
      if (!freshest || to - Date.parse(freshest) > STALE_DAYS * DAY) {
        say(`  The public log has not had a good look at any server since ${freshest ? shortDate(freshest) : 'it started'}: its statuses are stale.`);
      }
      const changed = servers.filter((s) => s.last_change_at && inWindow(s.last_change_at)).length;
      say(`  ${changed} of ${servers.length} public servers were first seen changed in this window.`);

      // Matches by fingerprint: a pin whose toolset hash is one the public
      // log recorded for a server. No names leave this machine.
      const bySet = new Map();
      for (const s of servers) if (typeof s.set_hash === 'string') { if (!bySet.has(s.set_hash)) bySet.set(s.set_hash, []); bySet.get(s.set_hash).push(s); }
      const lines = [];
      for (const k of ids) {
        const p = pins[k];
        const label = name(p.label || k, 32);
        for (const s of bySet.get(p.setHash) || []) lines.push(`    ${label} matches ${name(s.name)}: ${status(s).text}`);
        if (p.pending) for (const s of bySet.get(p.pending.setHash) || []) lines.push(`    ${label}: the change waiting for review is the toolset the public log records for ${name(s.name)} (${status(s).text})`);
      }
      // A team lock names its packages; match those by name.
      const lockFile = lock ? path.resolve(lock) : path.resolve('mcp-pin.lock');
      const doc = readLockQuiet(lockFile);
      if (lock && !doc) lines.push(`    Could not read ${name(lockFile, 80)} as an mcp-pin lock.`);
      if (doc) {
        const byName = new Map(servers.map((s) => [s.name, s]));
        for (const [key, e] of Object.entries(doc.servers)) {
          const pkg = e && e.package;
          const s = pkg && pkg.ecosystem === 'npm' && byName.get(pkg.name);
          if (!s) continue;
          const same = s.set_hash === e.setHash ? 'the public version matches the lock' : 'the public version differs from the lock';
          lines.push(`    lock: ${name(key, 32)} (${name(pkg.name)}): ${status(s).text}; ${same}`);
        }
      }
      say(lines.length ? `  Your servers in the public log: ${lines.length}` : '  None of your pins matches a toolset the public log records. The log covers public npm servers it can start without credentials.');
      for (const l of lines.slice(0, 20)) say(l);
      if (lines.length > 20) say(`    and ${lines.length - 20} more`);
    }
  }
  say(`  Drift of the week: ${SITE}/drift/`);
  return out.join('\n') + '\n';
}

module.exports = { digest, fetchPublic };
