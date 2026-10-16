#!/usr/bin/env node
'use strict';
// Gate 16 Oct 2026. The sign job runs this between downloading the crawl artifact and signing it.
// Untrusted packages ran in the crawl job, so its files are input, not truth:
//  - the log may only grow: the committed log must be a byte-exact prefix of the new one, and the committed signed head
//    must still describe entry tree_size-1 of the new log;
//  - state.json, last-crawl.json and crawls.ndjson must have the expected shape (ids are hex, counts are numbers).
// Usage: node crawler/append-check.js <folder with the committed data> <folder with the crawl artifact>
const fs = require('fs');
const path = require('path');
const { safeId } = require('./security');

function fail(msg) { process.stderr.write('append-check: ' + msg + '\n'); process.exit(1); }

function check(oldDir, newDir) {
  const oldLog = fs.readFileSync(path.join(oldDir, 'log.ndjson'));
  const newLog = fs.readFileSync(path.join(newDir, 'log.ndjson'));
  if (newLog.length < oldLog.length || !newLog.subarray(0, oldLog.length).equals(oldLog)) {
    fail('the new log does not start with the committed log: history was changed');
  }
  if (oldLog.length && oldLog[oldLog.length - 1] !== 0x0a) fail('the committed log does not end with a newline');
  const head = JSON.parse(fs.readFileSync(path.join(oldDir, 'head.json'), 'utf8'));
  const oldCount = oldLog.toString('utf8').split('\n').filter(Boolean).length;
  if (head.tree_size !== oldCount) fail(`the committed head says ${head.tree_size} entries, the committed log has ${oldCount}`);

  const state = JSON.parse(fs.readFileSync(path.join(newDir, 'state.json'), 'utf8'));
  if (!state || typeof state !== 'object' || !state.servers || typeof state.servers !== 'object') fail('state.json has no servers map');
  for (const [k, s] of Object.entries(state.servers)) {
    if (!safeId(k)) fail('state.json has an unsafe server id');
    if (!s || typeof s !== 'object') fail('state.json has a server that is not an object');
    if (s.id !== undefined && !safeId(s.id)) fail('state.json has an unsafe server id');
    if (s.tool_count !== undefined && !Number.isInteger(s.tool_count)) fail('state.json has a tool_count that is not an integer');
    for (const f of ['name', 'description', 'homepage', 'source']) if (s[f] !== undefined && s[f] !== null && typeof s[f] !== 'string') fail(`state.json has a ${f} that is not text`);
  }
  const last = JSON.parse(fs.readFileSync(path.join(newDir, 'last-crawl.json'), 'utf8'));
  if (!last || typeof last !== 'object' || Array.isArray(last)) fail('last-crawl.json is not an object');
  const crawls = path.join(newDir, 'crawls.ndjson');
  if (fs.existsSync(crawls)) {
    const oldCrawls = path.join(oldDir, 'crawls.ndjson');
    const a = fs.existsSync(oldCrawls) ? fs.readFileSync(oldCrawls) : Buffer.alloc(0);
    const b = fs.readFileSync(crawls);
    if (b.length < a.length || !b.subarray(0, a.length).equals(a)) fail('crawls.ndjson does not start with the committed one');
    for (const line of b.subarray(a.length).toString('utf8').split('\n').filter(Boolean)) JSON.parse(line);
  }
  return { oldEntries: oldCount, newBytes: newLog.length - oldLog.length };
}

module.exports = { check };

if (require.main === module) {
  const [oldDir, newDir] = process.argv.slice(2);
  if (!oldDir || !newDir) fail('usage: append-check.js <committed data> <crawl artifact>');
  try {
    const r = check(oldDir, newDir);
    process.stdout.write(`append-check: ok, ${r.oldEntries} committed entries kept, ${r.newBytes} bytes appended\n`);
  } catch (e) { fail(e.message); }
}
