'use strict';
/*
 * mcp-pin badge: Markdown for a README badge that says a project's MCP tools
 * are pinned with mcp-pin.
 *
 *   static (default)  one fixed image on the mcp-pin site, the same URL for
 *                     every project: it carries nothing about yours.
 *   --local <file>    the same image written into your repository, so the
 *                     README loads it from your own repo and nobody else.
 *   --ci              a GitHub Actions workflow that runs mcp-pin lock --check,
 *                     and GitHub's own status badge for it: the badge shows
 *                     the result of a real check, not a claim.
 *
 * A static badge is the repository owner's statement, checked by nobody. The
 * CI badge reports what the lock check found on its latest run. Neither ever
 * says "safe".
 */
const fs = require('fs');
const path = require('path');
const { badge } = require('../crawler/badge');

const VERSION = require('../package.json').version;
const SITE = 'https://mcp-pin.gautamkhosla.com';
const REPO_URL = 'https://github.com/GautamTalksDev/mcp-pin';
const STATIC_URL = SITE + '/badge/pinned.svg';
const LABEL = 'MCP tools';
const MESSAGE = 'pinned by mcp-pin';
const COLOR = '#1f6feb';
const WORKFLOW = 'mcp-pin-lock.yml';
// The same pinned versions mcp-pin's own workflows use.
const CHECKOUT = 'actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0';
const SETUP_NODE = 'actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0';

// The image the site serves at /badge/pinned.svg, and --local writes.
function pinnedSvg() {
  return badge(LABEL, MESSAGE, COLOR);
}

function staticMarkdown() {
  return `[![${LABEL}: ${MESSAGE}](${STATIC_URL})](${REPO_URL})`;
}

// A path inside the repository, relative to it, with forward slashes. Only
// a plain path: no URL, no "..", nothing that could become Markdown.
function relPath(file, root) {
  const rel = path.relative(root, path.resolve(file)).split(path.sep).join('/');
  if (!rel || rel.startsWith('../') || rel === '..' || path.isAbsolute(rel)) throw new Error('--local needs a file inside this folder, for example .github/mcp-pin.svg');
  if (!/^[A-Za-z0-9._/-]+\.svg$/.test(rel) || rel.split('/').some((p) => p === '..' || p === '.')) {
    throw new Error('--local needs a plain .svg path (letters, digits, . _ - /), for example .github/mcp-pin.svg');
  }
  return rel;
}

// Every folder on the way must be a real folder inside root, never a link,
// so the write cannot be steered outside the project.
function safeTarget(root, rel) {
  const parts = rel.split('/');
  let cur = root;
  for (let i = 0; i < parts.length - 1; i++) {
    cur = path.join(cur, parts[i]);
    let st = null;
    try { st = fs.lstatSync(cur); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (st && st.isSymbolicLink()) throw new Error(cur + ' is a symbolic link; not writing through it');
    if (st && !st.isDirectory()) throw new Error(cur + ' is not a folder');
  }
  return path.join(root, ...parts);
}

// Write the badge into the repository. An existing file is replaced only if
// it is a regular file that is already this badge.
function writeLocal(file, root = process.cwd()) {
  const rel = relPath(file, root);
  const target = safeTarget(root, rel);
  let st = null;
  try { st = fs.lstatSync(target); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (st) {
    if (!st.isFile()) throw new Error(target + ' exists and is not a regular file; not replacing it');
    if (!fs.readFileSync(target, 'utf8').includes(`aria-label="${LABEL}: ${MESSAGE}"`)) throw new Error(target + ' exists and is not an mcp-pin badge; not replacing it');
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = target + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, pinnedSvg(), { flag: 'wx' });
  fs.renameSync(tmp, target);
  return { file: target, markdown: `[![${LABEL}: ${MESSAGE}](${rel})](${REPO_URL})` };
}

// owner/name of the GitHub repository in this folder, from .git/config
// (read, never executed), or null.
function detectRepo(root = process.cwd()) {
  let text;
  try { text = fs.readFileSync(path.join(root, '.git', 'config'), 'utf8'); } catch { return null; }
  const m = /\[remote "origin"\][^[]*?url\s*=\s*(\S+)/.exec(text);
  if (!m) return null;
  const r = /github\.com[:/]([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/.exec(m[1]);
  return r ? validRepo(r[1] + '/' + r[2]) : null;
}

function validRepo(s) {
  const v = String(s || '');
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/.test(v) && !/\/\.{1,2}$/.test(v) ? v : null;
}

function validBranch(s) {
  const v = String(s || '');
  return /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(v) && !v.includes('..') && !v.endsWith('.lock') && !v.endsWith('/') ? v : null;
}

function workflow({ lock = 'mcp-pin.lock', config = '.mcp.json', branch = 'main' } = {}) {
  const arg = (s) => (typeof s === 'string' && /^[A-Za-z0-9._/-]+$/.test(s) && !s.startsWith('-') && !s.startsWith('/') &&
    !s.split('/').some((p) => p === '..' || p === '.' || p === '') ? s : null);
  if (!arg(lock) || !arg(config)) throw new Error('--lock and --config need plain relative paths (letters, digits, . _ - /)');
  const flags = (config === '.mcp.json' ? '' : ` --config ${config}`) + (lock === 'mcp-pin.lock' ? '' : ` --out ${lock}`);
  return [
    '# Written by mcp-pin badge --ci. Checks every local MCP server in ' + config + ' against',
    '# ' + lock + ' and fails when one no longer matches what the project approved.',
    '# Servers change without a commit to this repository, so it also runs daily.',
    '# Like any CI check, it starts the servers the checked-out config names: on a pull request',
    '# from a fork that is the config in that pull request, run with a read-only token; no secrets are passed to it.',
    '# The README badge for this workflow shows the result of its latest run.',
    'name: mcp-pin lock check',
    'on:',
    `  push: { branches: [${branch}] }`,
    '  pull_request:',
    "  schedule: [{ cron: '23 5 * * *' }]",
    '  workflow_dispatch:',
    'permissions: { contents: read }',
    'jobs:',
    '  lock-check:',
    '    runs-on: ubuntu-latest',
    '    timeout-minutes: 15',
    '    steps:',
    `      - uses: ${CHECKOUT}`,
    '        with: { persist-credentials: false }',
    `      - uses: ${SETUP_NODE}`,
    "        with: { node-version: '22' }",
    `      - run: npx -y mcp-pin@${VERSION} lock --check${flags}`,
    '',
  ].join('\n');
}

function ciMarkdown(repo, branch = 'main') {
  const base = `https://github.com/${repo}/actions/workflows/${WORKFLOW}`;
  return `[![mcp-pin lock check](${base}/badge.svg?branch=${encodeURIComponent(branch)})](${base})`;
}

// Write .github/workflows/mcp-pin-lock.yml, never over an existing file.
function writeWorkflow(text, root = process.cwd()) {
  const rel = '.github/workflows/' + WORKFLOW;
  const target = safeTarget(root, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text, { flag: 'wx' });
  return target;
}

module.exports = {
  pinnedSvg, staticMarkdown, writeLocal, detectRepo, validRepo, validBranch, workflow, ciMarkdown, writeWorkflow, relPath,
  STATIC_URL, WORKFLOW, LABEL, MESSAGE,
};
