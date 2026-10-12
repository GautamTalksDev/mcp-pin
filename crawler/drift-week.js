'use strict';
/*
 * Drift of the week: one change from the public log each ISO week (Monday to
 * Sunday, UTC), picked by fixed rules and published as a page, a card (SVG
 * and PNG) and a post for a post queue. site/build.js renders it from the
 * signed log and state.json, the site's own public data.
 *
 * Only a change that is plausibly the server's own doing can be picked:
 *  - both listings were taken under the same probe conditions (probe_env,
 *    recorded from 6 October 2026), so the probe did not cause it;
 *  - the new toolset is not one the server listed before (servers that flip
 *    between versions list differently on every launch);
 *  - the server did not change on 3 or more days of the week, and is not one
 *    of the servers known to list different definitions on every launch;
 *  - its name is a plain package name, and it is not a big company's server.
 * The biggest qualifying change wins. A tool whose description stayed
 * byte-identical while its schema or annotations moved (what a review of the
 * descriptions misses) counts double. Like the monthly report, the card gives
 * counts and dates, never the mechanical change labels against a named
 * server.
 */
const { toolChanges } = require('./drift-report');
const { safeId } = require('./security');
const card = require('../src/card');

const SITE = process.env.SITE_URL || 'https://mcp-pin.gautamkhosla.com';
const HOST = SITE.replace(/^https?:\/\//, '');
// The first full week in which both sides of a change carry probe_env.
const START_WEEK = '2026-W41';
const DAY = 86400000;
const SAFE_NAME = /^[@A-Za-z0-9._/-]{1,80}$/;
// Listed in the September report's correction: they list different definitions on every launch.
const UNSTABLE = new Set(['notion-mcp-server', 'agent402-mcp', '@nordsym/apiclaw', '@cloudbase/cloudbase-mcp']);
// The post goes out as marketing copy, which never names a big AI company's tools.
const BIG = /anthropic|claude|openai|chatgpt|\bgpt|codex|gemini|google|bard|copilot|microsoft|\bms-|azure|github|playwright|\bmeta\b|llama|amazon|\baws\b|bedrock|mistral|perplexity|\bxai\b|grok|deepseek|cursor|windsurf|modelcontextprotocol/i;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ISO 8601 week id ("2026-W41") of a moment, in UTC.
function weekId(t) {
  const x = new Date(t);
  const d = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7)); // the Thursday of its week decides the year
  const week = Math.ceil(((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

// Monday 00:00 UTC of an ISO week, and the Monday after.
function bounds(id) {
  const m = /^(\d{4})-W(\d{2})$/.exec(String(id));
  if (!m) throw new Error('not an ISO week: ' + id);
  const jan4 = new Date(Date.UTC(+m[1], 0, 4));
  const start = jan4.getTime() - ((jan4.getUTCDay() + 6) % 7) * DAY + (+m[2] - 1) * 7 * DAY;
  return { start, end: start + 7 * DAY };
}

// Every complete week from START_WEEK up to the one before `now`.
function weeks(now = Date.now()) {
  const out = [];
  const last = bounds(weekId(now)).start; // this week has not ended
  for (let t = bounds(START_WEEK).start; t < last; t += 7 * DAY) out.push(weekId(t));
  return out;
}

function range(id) {
  const { start, end } = bounds(id);
  const a = new Date(start), b = new Date(end - DAY);
  const ma = MONTHS[a.getUTCMonth()], mb = MONTHS[b.getUTCMonth()];
  return ma === mb
    ? `${a.getUTCDate()} to ${b.getUTCDate()} ${mb} ${b.getUTCFullYear()}`
    : `${a.getUTCDate()} ${ma} to ${b.getUTCDate()} ${mb} ${b.getUTCFullYear()}`;
}

const sameProbe = (a, b) => a.probe_env !== undefined && b.probe_env !== undefined && JSON.stringify(a.probe_env) === JSON.stringify(b.probe_env);

/*
 * histories: Map(server id -> its log entries in order). state: state.json.
 * Returns { week, pick, considered, setAside } where pick is null when no
 * change qualified.
 */
function pickWeek(histories, state, id) {
  const { start, end } = bounds(id);
  const setAside = { probe: 0, flip: 0, unstable: 0, listed: 0, name: 0, big: 0 };
  const cands = [];
  for (const [sid, hist] of histories) {
    if (!safeId(sid) || hist.length < 2) continue;
    const events = [];
    for (let i = 1; i < hist.length; i++) {
      const t = Date.parse(hist[i].observed_at);
      if (t >= start && t < end && hist[i].set_hash !== hist[i - 1].set_hash) events.push(i);
    }
    if (!events.length) continue;
    const name = hist[hist.length - 1].server_name;
    if (typeof name !== 'string' || !SAFE_NAME.test(name)) { setAside.name++; continue; }
    if (UNSTABLE.has(name)) { setAside.listed++; continue; }
    if (BIG.test(name)) { setAside.big++; continue; }
    if (new Set(events.map((i) => hist[i].observed_at.slice(0, 10))).size >= 3) { setAside.unstable++; continue; }
    for (const i of events) {
      const prev = hist[i - 1], cur = hist[i];
      if (!sameProbe(prev, cur)) { setAside.probe++; continue; }
      if (hist.slice(0, i - 1).some((e) => e.set_hash === cur.set_hash)) { setAside.flip++; continue; }
      const c = toolChanges(prev, cur);
      const total = c.changed + c.added + c.removed;
      if (!total) continue;
      cands.push({ id: sid, name, prev, cur, c, score: c.schemaOnly * 2 + total });
    }
  }
  cands.sort((a, b) => b.score - a.score || (a.cur.observed_at < b.cur.observed_at ? 1 : a.cur.observed_at > b.cur.observed_at ? -1 : 0) || (a.name < b.name ? -1 : 1));
  const top = cands[0] || null;
  let pick = null;
  if (top) {
    // The last look before the change is in state only for a server's latest change.
    const st = (state && state.servers && state.servers[top.id]) || {};
    const latest = st.last_change_at && Math.abs(Date.parse(st.last_change_at) - Date.parse(top.cur.observed_at)) < 60000;
    pick = {
      id: top.id, name: top.name,
      firstSeen: top.cur.observed_at,
      lookBefore: latest && st.last_change_after ? st.last_change_after : null,
      changed: top.c.changed, schemaOnly: top.c.schemaOnly, added: top.c.added, removed: top.c.removed,
      toolCount: Array.isArray(top.cur.tools) ? top.cur.tools.length : 0,
    };
  }
  return { week: id, pick, considered: cands.length, setAside };
}

const s = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
const day = (iso) => card.shortDate(iso);

function seen(p) {
  if (!p.lookBefore) return `first seen ${day(p.firstSeen)}`;
  const a = day(p.lookBefore), b = day(p.firstSeen);
  return a === b ? `seen ${b}` : `between ${a} and ${b}`;
}

// "Description unchanged" is toolChanges' schemaOnly: the description is
// byte-identical and something else in the definition (input schema, output
// schema, annotations, title) moved.
function summary(p) {
  const u = p.schemaOnly;
  if (p.changed && u === p.changed) return `${s(p.changed, 'tool')} changed. ${p.changed === 1 ? 'Its description' : 'Every description'} stayed byte-identical.`;
  if (u) return `${s(p.changed, 'tool')} changed; ${u} kept a byte-identical description.`;
  if (p.changed) return `${s(p.changed, 'tool definition')} changed.`;
  return [p.added ? `${s(p.added, 'tool')} added` : '', p.removed ? `${s(p.removed, 'tool')} removed` : ''].filter(Boolean).join(', ') + '.';
}

function cardSpec(w) {
  const p = w.pick;
  const kv = (name, text, level) => ({ name, inline: true, labels: [{ text, level }] });
  const items = [];
  if (p.changed) {
    items.push(kv('tools changed', p.schemaOnly === p.changed ? `${p.changed}, every description unchanged`
      : p.schemaOnly ? `${p.changed}, ${p.schemaOnly} with the description unchanged` : String(p.changed), p.schemaOnly ? 'high' : 'medium'));
  }
  if (p.added || p.removed) items.push(kv('added, removed', `${p.added} added, ${p.removed} removed`, 'medium'));
  items.push(kv('tools in all', String(p.toolCount), 'low'));
  items.push(kv('when', seen(p), 'low'));
  return {
    tag: 'Drift of the week',
    eyebrow: `MCP-PIN PUBLIC LOG \u00b7 ${range(w.week).toUpperCase()}`,
    headline: p.name,
    sub: summary(p),
    items,
    more: `Every diff: ${HOST}/servers/${p.id}`,
    foot: 'From the signed public log \u00b7 picked by fixed rules \u00b7 not a verdict on the server',
    url: HOST,
    fine: 'Most changes are ordinary releases.',
  };
}

function postText(w) {
  const p = w.pick;
  const both = [p.added ? `added ${s(p.added, 'tool')}` : '', p.removed ? `removed ${s(p.removed, 'tool')}` : ''].filter(Boolean).join(' and ');
  let what;
  if (p.changed && p.schemaOnly === p.changed) what = `${p.name} changed ${s(p.changed, 'tool definition')}, and in ${p.changed === 1 ? 'it' : 'every one'} the description stayed byte-identical: only the schema or annotations moved.`;
  else if (p.schemaOnly) what = `${p.name} changed ${s(p.changed, 'tool definition')}. In ${p.schemaOnly} of them the description stayed byte-identical and only the schema or annotations moved.`;
  else if (p.changed) what = `${p.name} changed ${s(p.changed, 'tool definition')}.`;
  else what = `${p.name} ${both}.`;
  const also = p.changed && both ? ` It also ${both}.` : '';
  const why = p.schemaOnly ? '\n\nA review that reads only the descriptions would see nothing. The rest of a definition still shapes what the model and the client do.' : '';
  return `Drift of the week, ${range(w.week)}: ${what}${also}${why}\n\nEvery diff is public: ${SITE}/servers/${p.id}\n\n` +
    'From the signed public log of MCP tool definitions at mcp-pin. A change is not a verdict on the server; most are ordinary releases.';
}

const RULES = [
  'One change per ISO week (Monday to Sunday, UTC), from the signed public log.',
  'Both listings were taken under the same recorded probe conditions, so the probe did not cause the change.',
  'The new toolset is not one the server listed before.',
  'The server did not change on 3 or more days of the week and is not known to list differently on every launch.',
  'The biggest change wins. A tool whose description stayed byte-identical while its schema or annotations moved counts double.',
];

function weekJson(w, head, now = new Date()) {
  const page = `${SITE}/drift/${w.week}.html`;
  const base = {
    week: w.week, from: new Date(bounds(w.week).start).toISOString().slice(0, 10), to: new Date(bounds(w.week).end - DAY).toISOString().slice(0, 10),
    status: w.pick ? 'ready' : 'none', page,
  };
  const tail = {
    considered: w.considered, set_aside: w.setAside, rules: RULES,
    log: head ? { tree_size: head.tree_size, root_hash: head.root_hash, signed_at: head.signed_at } : null,
    generated_at: now.toISOString(),
  };
  if (!w.pick) return Object.assign(base, { post: null }, tail);
  const p = w.pick;
  return Object.assign(base, {
    server: { id: p.id, name: p.name, history: `${SITE}/servers/${p.id}.html` },
    change: { first_seen: p.firstSeen, last_look_before: p.lookBefore, tools_changed: p.changed, description_unchanged: p.schemaOnly, tools_added: p.added, tools_removed: p.removed, tool_count: p.toolCount },
    card: { svg: `${SITE}/drift/${w.week}.svg`, png: `${SITE}/drift/${w.week}.png`, alt: `Drift of the week, ${range(w.week)}: ${p.name}. ${summary(p)}` },
    post: { text: postText(w), link: page },
  }, tail);
}

module.exports = { weekId, bounds, weeks, range, pickWeek, cardSpec, postText, weekJson, summary, seen, RULES, START_WEEK, BIG, UNSTABLE };
