'use strict';
/*
 * Shareable cards, drawn the same way as SVG and as PNG: the "drift caught"
 * card from mcp-pin share, and the site's drift of the week.
 *
 * Every string on a card may come from a server (a tool name, a field name)
 * or from a config (a server label). Text is reduced to visible characters,
 * capped in length and escaped for XML in the SVG; the PNG draws printable
 * ASCII only. Markdown puts every such string in a code span whose fence is
 * longer than any backtick run inside it, so it cannot become a link, an
 * image, HTML or a mention.
 */
const { visible } = require('./diff');
const { Raster, fits } = require('./png');

const W = 1200, H = 630, PAD = 72;
const INK = '#f3ede2', INK2 = '#c9c1b4', INK3 = '#958c80', BG = '#0b0a09', LINE = '#2a2520';
const SEAL = '#d4271f', SEAL_HI = '#ff5c4f', AMBER = '#e5a84d';
const LEVEL = { high: SEAL_HI, medium: AMBER, low: INK3 };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Characters XML 1.0 does not allow, plus lone surrogates, never reach a card:
// visible() already writes controls and invisible characters as \u{...}.
function plainText(s) {
  return visible(String(s == null ? '' : s)).replace(/[\u{fffe}\u{ffff}]/gu, '?');
}

// Cap by code points, so a cap never splits a surrogate pair.
function clip(s, n) {
  const a = Array.from(plainText(s));
  return a.length <= n ? a.join('') : a.slice(0, Math.max(1, n - 3)).join('') + '...';
}

function xml(s) {
  return plainText(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// A Markdown code span that holds any text: newlines are already \u{a}, and
// the fence is one backtick longer than the longest run inside.
function mdCode(s, n = 80) {
  const t = clip(s, n);
  let run = 0;
  for (const m of t.matchAll(/`+/g)) run = Math.max(run, m[0].length);
  const fence = '`'.repeat(run + 1);
  const pad = /^[` ]|[` ]$/.test(t) ? ' ' : '';
  return fence + pad + t + pad + fence;
}

function shortDate(iso) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return 'an unknown date';
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

// Greedy word wrap to `max` characters a line, at most `lines` lines; the
// last line is clipped if the text runs over.
function wrap(text, max, lines) {
  const words = plainText(text).split(/\s+/).filter(Boolean);
  const out = [];
  let cur = '';
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= max) cur += ' ' + w;
    else {
      out.push(cur);
      cur = w;
      if (out.length === lines - 1) { cur = words.slice(i).join(' '); break; }
    }
  }
  if (cur) out.push(cur);
  return out.slice(0, lines).map((l) => clip(l, max));
}

/*
 * A card spec:
 *   tag       a word or two for the pill, top right ("Drift caught")
 *   eyebrow   small line, top left
 *   headline  one or two lines, large
 *   sub       one line under the headline
 *   items     [{ name, labels: [{ text, level }] }]: a name in mono with its
 *             labels on the lines below it, or with inline: true a key and
 *             one value on a single line
 *   more      a line after the items ("2 more changes")
 *   foot      the line above the small print
 *   fine      the small print; url sits at its right
 * Items stop at MAX_LINES lines; whatever is left is counted in "more".
 */
const HEAD_CHARS = 35, SUB_CHARS = 58, NAME_CHARS = 52, LABEL_CHARS = 54, KEY_CHARS = 16, VALUE_CHARS = 41, FOOT_CHARS = 86, URL_CHARS = 40;
const MAX_LINES = 5;

function layout(spec) {
  const url = clip(spec.url || '', URL_CHARS);
  const lines = [];
  let shown = 0;
  const items = spec.items || [];
  for (const it of items) {
    const need = it.inline ? 1 : 1 + Math.min(3, (it.labels || []).length);
    if (lines.length + need > MAX_LINES) break;
    if (it.inline) {
      const l = (it.labels || [])[0] || { text: '' };
      lines.push({ kind: 'kv', key: clip(it.name, KEY_CHARS), value: clip(l.text, VALUE_CHARS), level: LEVEL[l.level] ? l.level : 'low' });
    } else {
      lines.push({ kind: 'name', text: clip(it.name, NAME_CHARS) });
      for (const l of (it.labels || []).slice(0, 3)) lines.push({ kind: 'label', text: clip(l.text, LABEL_CHARS), level: LEVEL[l.level] ? l.level : 'low' });
    }
    shown++;
  }
  const left = items.length - shown;
  let more = spec.more ? clip(spec.more, FOOT_CHARS) : '';
  if (left > 0) more = `${left} more change${left === 1 ? '' : 's'}`;
  return {
    tag: clip(spec.tag || '', 22),
    eyebrow: clip(spec.eyebrow || '', 56),
    headline: wrap(spec.headline, HEAD_CHARS, 2),
    sub: spec.sub ? clip(spec.sub, SUB_CHARS) : '',
    lines,
    more,
    foot: clip(spec.foot || '', FOOT_CHARS),
    url,
    // the small print shares its line with the url
    fine: spec.fine ? clip(spec.fine, Math.max(20, 86 - url.length - 4)) : '',
    accent: spec.accent === 'amber' ? AMBER : SEAL,
  };
}

const SANS = 'font-family="Hanken Grotesk, Segoe UI, Helvetica, Arial, sans-serif"';
const SERIF = 'font-family="Fraunces, Iowan Old Style, Georgia, serif"';
const MONO = 'font-family="IBM Plex Mono, SFMono-Regular, Menlo, Consolas, monospace"';

function svg(spec) {
  const L = layout(spec);
  const t = [];
  const text = (x, y, s, attrs) => t.push(`<text x="${x}" y="${y}" ${attrs}>${xml(s)}</text>`);
  const tagW = Math.max(120, L.tag.length * 13 + 48);
  t.push(`<rect width="${W}" height="${H}" fill="${BG}"/>`);
  t.push(`<rect x="24" y="24" width="${W - 48}" height="${H - 48}" rx="18" fill="none" stroke="${LINE}" stroke-width="2"/>`);
  t.push(`<rect x="24" y="96" width="6" height="${H - 192}" fill="${L.accent}"/>`);
  t.push(`<circle cx="${PAD + 7}" cy="77" r="7" fill="${L.accent}"/>`);
  text(PAD + 26, 84, L.eyebrow, `${SANS} font-size="20" font-weight="600" letter-spacing="1.6" fill="${INK3}"`);
  if (L.tag) {
    t.push(`<rect x="${W - PAD - tagW}" y="56" width="${tagW}" height="42" rx="21" fill="${L.accent}"/>`);
    text(W - PAD - tagW / 2, 83, L.tag.toUpperCase(), `${SANS} font-size="17" font-weight="700" letter-spacing="2.4" fill="#ffffff" text-anchor="middle"`);
  }
  let y = 186;
  for (const line of L.headline) { text(PAD, y, line, `${SERIF} font-size="58" fill="${INK}"`); y += 64; }
  if (L.sub) { text(PAD, y - 6, L.sub, `${SANS} font-size="26" fill="${INK2}"`); y += 34; }
  y += 22;
  for (const l of L.lines) {
    if (l.kind === 'name') text(PAD, y, l.text, `${MONO} font-size="24" font-weight="500" fill="${INK}"`);
    else if (l.kind === 'label') {
      t.push(`<rect x="${PAD + 4}" y="${y - 13}" width="10" height="10" rx="2" fill="${LEVEL[l.level]}"/>`);
      text(PAD + 26, y, l.text, `${SANS} font-size="23" fill="${LEVEL[l.level]}"`);
    } else {
      text(PAD, y, l.key, `${MONO} font-size="22" fill="${INK3}"`);
      text(PAD + 300, y, l.value, `${SANS} font-size="23" fill="${LEVEL[l.level] === INK3 ? INK2 : LEVEL[l.level]}"`);
    }
    y += 38;
  }
  if (L.more) text(PAD, y, L.more, `${SANS} font-size="20" fill="${INK3}"`);
  text(PAD, H - 92, L.foot, `${SANS} font-size="20" fill="${INK2}"`);
  if (L.fine) text(PAD, H - 56, L.fine, `${SANS} font-size="16" fill="${INK3}"`);
  if (L.url) text(W - PAD, H - 56, L.url, `${MONO} font-size="16" fill="${INK3}" text-anchor="end"`);
  const label = [L.tag ? L.tag + '.' : '', L.headline.join(' '), L.sub].filter(Boolean).join(' ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${xml(label)}">\n` +
    `<title>${xml(label)}</title>\n${t.join('\n')}\n</svg>\n`;
}

// The same card in the bitmap font. "\u00b7" separators become "|", which
// the font has.
function png(spec) {
  const L = layout(spec);
  const dot = (s) => String(s).replace(/ \u00b7 /g, '  |  ');
  const fit = (s, px, scale) => clip(s, fits(px, scale));
  const r = new Raster(W, H, BG);
  r.rect(24, 24, W - 48, 2, LINE); r.rect(24, H - 26, W - 48, 2, LINE);
  r.rect(24, 24, 2, H - 48, LINE); r.rect(W - 26, 24, 2, H - 48, LINE);
  r.rect(24, 96, 6, H - 192, L.accent);
  r.rect(PAD, 70, 14, 14, L.accent);
  const brow = dot(L.eyebrow);
  const room = W - PAD * 2 - 28 - (L.tag ? L.tag.length * 18 + 36 : 0) - 24;
  const es = fits(room, 3) >= brow.length ? 3 : 2;
  r.text(PAD + 28, es === 3 ? 66 : 70, fit(brow, room, es), es, INK3);
  if (L.tag) {
    const tag = L.tag.toUpperCase();
    const tw = tag.length * 18 + 36;
    r.rect(W - PAD - tw, 56, tw, 42, L.accent);
    r.text(W - PAD - tw + 18, 65, tag, 3, '#ffffff');
  }
  let y = 134;
  for (const line of L.headline) { r.text(PAD, y, fit(line, W - PAD * 2, 5), 5, INK); y += 56; }
  if (L.sub) { r.text(PAD, y + 4, fit(dot(L.sub), W - PAD * 2, 3), 3, INK2); y += 36; }
  y += 30;
  for (const l of L.lines) {
    if (l.kind === 'name') r.text(PAD, y, fit(l.text, W - PAD * 2, 3), 3, INK);
    else if (l.kind === 'label') {
      r.rect(PAD + 4, y + 6, 10, 10, LEVEL[l.level]);
      r.text(PAD + 28, y, fit(l.text, W - PAD * 2 - 28, 3), 3, LEVEL[l.level]);
    } else {
      r.text(PAD, y, l.key, 3, INK3);
      r.text(PAD + 300, y, fit(l.value, W - PAD * 2 - 300, 3), 3, LEVEL[l.level] === INK3 ? INK2 : LEVEL[l.level]);
    }
    y += 38;
  }
  if (L.more) r.text(PAD, y + 2, fit(dot(L.more), W - PAD * 2, 2), 2, INK3);
  r.text(PAD, H - 110, fit(dot(L.foot), W - PAD * 2, 2), 2, INK2);
  const url = fit(L.url, 480, 2);
  if (url) r.text(W - PAD - url.length * 12 + 2, H - 76, url, 2, INK3);
  if (L.fine) r.text(PAD, H - 76, fit(L.fine, W - PAD * 2 - url.length * 12 - 36, 2), 2, INK3);
  return r.png();
}

module.exports = { svg, png, layout, xml, mdCode, clip, wrap, shortDate, plainText, W, H, MAX_LINES };
