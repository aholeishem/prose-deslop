#!/usr/bin/env node
// Downloads the human-written reference corpus listed in corpus/human-urls.tsv
// into the git-ignored cache at corpus/cache/human/<id>.txt.
//
// Zero dependencies (Node 20+). The downloaded texts are never committed.
//
// Usage:
//   node scripts/fetch-corpus.mjs                 fetch everything not yet cached
//   node scripts/fetch-corpus.mjs --only <id>     fetch (or re-fetch) one entry; comma-separate several
//   node scripts/fetch-corpus.mjs --reextract     rebuild every .txt from the cached raw downloads, no network
//
// Raw downloads are kept in corpus/cache/raw/ so the extractor can be improved
// and re-run without hitting the network again.

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';

const ROOT = new URL('../corpus/', import.meta.url);
const MANIFEST = new URL('human-urls.tsv', ROOT);
const OUT_DIR = new URL('cache/human/', ROOT);
const RAW_DIR = new URL('cache/raw/', ROOT);

const USER_AGENT = 'Mozilla/5.0 (compatible; text-corpus-fetcher/1.0)';
const HOST_DELAY_MS = 1500;
const TIMEOUT_MS = 30_000;
const MAX_WORDS = 3000;
const MIN_WORDS = 250;
const CUTOFF = '20221130'; // Wayback snapshots must predate this (YYYYMMDD)

// ---------------------------------------------------------------- CLI

const args = process.argv.slice(2);
let only = null;
let reextract = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--only') only = new Set((args[++i] ?? '').split(',').filter(Boolean));
  else if (args[i] === '--reextract') reextract = true;
  else if (args[i] === '--help' || args[i] === '-h') {
    console.log('Usage: node scripts/fetch-corpus.mjs [--only <id>[,<id>...]] [--reextract]');
    process.exit(0);
  } else {
    console.error(`Unknown argument: ${args[i]}`);
    process.exit(2);
  }
}

// ---------------------------------------------------------------- manifest

function readManifest() {
  const lines = readFileSync(MANIFEST, 'utf8').split(/\r?\n/);
  const header = lines.shift().split('\t');
  const col = (name) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`manifest is missing column "${name}"`);
    return i;
  };
  const [iId, iKind, iYear, iUrl, iTitle] = ['id', 'kind', 'year', 'url', 'title'].map(col);
  const entries = [];
  const seen = new Set();
  for (const line of lines) {
    if (!line.trim() || line.startsWith('#')) continue;
    const f = line.split('\t');
    const e = { id: f[iId], kind: f[iKind], year: f[iYear], url: f[iUrl], title: f[iTitle] ?? '' };
    if (!/^[a-z0-9][a-z0-9-]*$/.test(e.id)) throw new Error(`bad id: ${e.id}`);
    if (seen.has(e.id)) throw new Error(`duplicate id: ${e.id}`);
    seen.add(e.id);
    entries.push(e);
  }
  return entries;
}

// ---------------------------------------------------------------- fetching

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastHit = new Map();

async function politeFetch(url) {
  const host = new URL(url).host;
  const wait = (lastHit.get(host) ?? 0) + HOST_DELAY_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastHit.set(host, Date.now());
  return fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      'user-agent': USER_AGENT,
      accept: 'text/html,application/xhtml+xml,text/plain,text/markdown;q=0.9,*/*;q=0.5',
      'accept-language': 'en',
    },
  });
}

function waybackTimestamp(url) {
  const m = /web\.archive\.org\/web\/(\d{4,14})/.exec(url);
  return m ? m[1] : null;
}

async function download(url) {
  const ts = waybackTimestamp(url);
  if (ts && ts.slice(0, 8) >= CUTOFF) throw new Error(`snapshot ${ts} is not before ${CUTOFF}`);
  let res = await politeFetch(url);
  if (res.status === 429 || res.status === 503) {
    const after = Number(res.headers.get('retry-after'));
    await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 120) * 1000 : 30_000);
    res = await politeFetch(url);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  // Wayback redirects to the nearest capture, which could be after the cutoff.
  const finalTs = waybackTimestamp(res.url);
  if (ts && finalTs && finalTs.slice(0, 8) >= CUTOFF) {
    throw new Error(`redirected to snapshot ${finalTs}, not before ${CUTOFF}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  return { buf, contentType: res.headers.get('content-type') ?? '', finalUrl: res.url };
}

function decode(buf, contentType) {
  let charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  if (!charset) {
    const head = buf.subarray(0, 4096).toString('latin1');
    charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  }
  let text;
  try {
    text = new TextDecoder((charset || 'utf-8').toLowerCase()).decode(buf);
  } catch {
    text = new TextDecoder('utf-8').decode(buf);
  }
  // Undeclared or wrongly declared legacy encodings: many U+FFFD means it was not UTF-8.
  const bad = text.match(/�/g)?.length ?? 0;
  if (bad > 5 && bad > text.length / 2000) text = new TextDecoder('windows-1252').decode(buf);
  return text;
}

// ---------------------------------------------------------------- extraction

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚',
  ldquo: '“', rdquo: '”', bdquo: '„', hellip: '…', bull: '•',
  middot: '·', laquo: '«', raquo: '»', lsaquo: '‹', rsaquo: '›',
  copy: '©', reg: '®', trade: '™', deg: '°', plusmn: '±',
  times: '×', divide: '÷', frac12: '½', frac14: '¼', frac34: '¾',
  cent: '¢', pound: '£', euro: '€', yen: '¥', sect: '§', para: '¶',
  dagger: '†', Dagger: '‡', prime: '′', Prime: '″', shy: '',
  zwj: '', zwnj: '', lrm: '', rlm: '', iexcl: '¡', iquest: '¿', larr: '←',
  rarr: '→', uarr: '↑', darr: '↓', harr: '↔', minus: '−',
  hyphen: '-', dash: '‐', ast: '*', num: '#', percnt: '%', commat: '@', lowbar: '_',
  agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', aelig: 'æ',
  ccedil: 'ç', egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë', igrave: 'ì', iacute: 'í',
  icirc: 'î', iuml: 'ï', ntilde: 'ñ', ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ',
  ouml: 'ö', oslash: 'ø', ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü', yacute: 'ý',
  yuml: 'ÿ', szlig: 'ß', Agrave: 'À', Aacute: 'Á', Acirc: 'Â', Auml: 'Ä', Aring: 'Å',
  AElig: 'Æ', Ccedil: 'Ç', Egrave: 'È', Eacute: 'É', Ecirc: 'Ê', Iacute: 'Í', Ntilde: 'Ñ',
  Oacute: 'Ó', Ouml: 'Ö', Oslash: 'Ø', Uacute: 'Ú', Uuml: 'Ü', oelig: 'œ', OElig: 'Œ',
  scaron: 'š', Scaron: 'Š',
};

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);?/gi, (m, name) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return m;
      if (code === 0xa0) return ' ';
      // Windows-1252 code points mislabelled as numeric references.
      if (code >= 0x80 && code <= 0x9f) return new TextDecoder('windows-1252').decode(Uint8Array.of(code));
      return String.fromCodePoint(code);
    }
    // Named entities need the semicolon unless they are one of the legacy bare forms.
    if (!m.endsWith(';') && !/^(amp|lt|gt|quot|nbsp|copy|reg)$/i.test(name)) return m;
    return ENTITIES[name] ?? ENTITIES[name.toLowerCase()] ?? m;
  });
}

const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

/** End index (exclusive) of the element whose opening tag starts at `start`. */
function elementEnd(html, start, name) {
  const re = new RegExp(`<(/?)${name}\\b(?:[^>"']|"[^"]*"|'[^']*')*>`, 'gi');
  re.lastIndex = start;
  let depth = 0;
  let m;
  while ((m = re.exec(html))) {
    if (m[0].endsWith('/>')) continue;
    depth += m[1] ? -1 : 1;
    if (depth === 0) return m.index + m[0].length;
  }
  return html.length;
}

/** All top-level-ish elements with the given tag name: [{start, end, attrs}]. */
function findElements(html, name) {
  const out = [];
  const re = new RegExp(`<${name}\\b((?:[^>"']|"[^"]*"|'[^']*')*)>`, 'gi');
  let m;
  while ((m = re.exec(html))) {
    const end = elementEnd(html, m.index, name);
    out.push({ start: m.index, end, attrs: m[1] });
    re.lastIndex = end; // skip nested ones
  }
  return out;
}

function removeBalanced(html, name) {
  let out = '';
  let pos = 0;
  for (const el of findElements(html, name)) {
    out += html.slice(pos, el.start);
    pos = el.end;
  }
  return out + html.slice(pos);
}

const BOILERPLATE_TOKEN =
  /(^|[-_])(comments?|commentlist|disqus(_thread)?|respond|sidebar|widgets?|share|sharing|sharedaddy|social|related|relatedposts|newsletter|subscribe|subscription|signup|cookies?|consent|gdpr|breadcrumbs?|popup|modal|advert|advertisement|ads|ad-slot|promo|navigation|navbar|menu|pagination|post-navigation|nav-links|skip-link|screen-reader-text|visually-hidden|sr-only|author-bio|tags|tag-links|cat-links)([-_]|$)/i;
const NOT_BOILERPLATE_TOKEN = /^(has|with|no|is|page|body|single|archive|template|layout|tag-\w|wp-embed)/i;

function attrTokens(attrs) {
  const tokens = [];
  for (const m of attrs.matchAll(/\b(class|id|role)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    tokens.push(...(m[3] ?? m[4] ?? m[5] ?? '').split(/\s+/).filter(Boolean));
  }
  return tokens;
}

function isBoilerplateAttrs(attrs) {
  // Content readers never see: the `hidden` attribute or aria-hidden="true".
  if (/(^|\s)hidden(\s|=|$)/i.test(attrs.replace(/"[^"]*"|'[^']*'/g, '""'))) return true;
  if (/\baria-hidden\s*=\s*["']?true/i.test(attrs)) return true;
  return attrTokens(attrs).some((t) => {
    if (/^(navigation|banner|contentinfo|complementary|search|dialog)$/i.test(t)) return true; // ARIA roles
    return !NOT_BOILERPLATE_TOKEN.test(t) && BOILERPLATE_TOKEN.test(t);
  });
}

const countWords = (s) => (s.match(/[A-Za-zÀ-ɏ0-9]+(?:['’][A-Za-z]+)?/g) ?? []).length;
const quickText = (html) => decodeEntities(html.replace(/<[^>]*>/g, ' '));

// Comment threads can outweigh the article, so these go regardless of size.
const COMMENT_TOKEN = /^(comments?|commentlist|comment-list|comments-area|comments-section|comment-section|comments-block|comment-holder|disqus_thread|respond|responses|discussion)$/i;

/** Remove class/id-flagged boilerplate blocks, unless a block holds most of the text. */
function removeFlaggedBlocks(html) {
  const total = countWords(quickText(html)) || 1;
  const re = /<(div|section|ul|ol|aside|table|nav|details|dl)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  let out = '';
  let pos = 0;
  let m;
  while ((m = re.exec(html))) {
    if (!isBoilerplateAttrs(m[2])) continue;
    const end = elementEnd(html, m.index, m[1]);
    const isComments = attrTokens(m[2]).some((t) => COMMENT_TOKEN.test(t));
    const words = countWords(quickText(html.slice(m.index, end)));
    if (!isComments && words > total * 0.5) continue; // a wrapper, not a widget
    out += html.slice(pos, m.index);
    pos = end;
    re.lastIndex = end;
  }
  return out + html.slice(pos);
}

const CONTENT_HINT =
  /(^|[-_])(entry-content|post-content|post-body|postbody|article-body|article-content|articlebody|story-body|story-content|blog-post|post-entry|entry-body|body-text|article__body|rich-text|prose|markdown-body|content-body|single-content|main-content|maincontent|post|entry|article|content)([-_]|$)/i;

function largest(html, elements) {
  let best = null;
  let bestWords = 0;
  for (const el of elements) {
    const w = countWords(quickText(html.slice(el.start, el.end)));
    if (w > bestWords) { best = el; bestWords = w; }
  }
  return best ? { html: html.slice(best.start, best.end), words: bestWords } : null;
}

function pickContainer(html) {
  const article = largest(html, findElements(html, 'article'));
  if (article && article.words >= 150) return article.html;
  const mains = [...findElements(html, 'main')];
  for (const m of html.matchAll(/<(div|section)\b((?:[^>"']|"[^"]*"|'[^']*')*\brole\s*=\s*["']?main\b(?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    mains.push({ start: m.index, end: elementEnd(html, m.index, m[1]) });
  }
  const main = largest(html, mains);
  if (main && main.words >= 150) return main.html;
  // Older blogs: a div whose class/id names the post body.
  const hinted = [];
  for (const m of html.matchAll(/<(div|section|td)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    if (attrTokens(m[2]).some((t) => CONTENT_HINT.test(t))) {
      hinted.push({ start: m.index, end: elementEnd(html, m.index, m[1]) });
    }
  }
  const hint = largest(html, hinted);
  if (hint && hint.words >= 200) return hint.html;
  const body = findElements(html, 'body')[0];
  return body ? html.slice(body.start, body.end) : html;
}

const BLOCK_TAGS = new Set([
  'p', 'div', 'section', 'article', 'main', 'li', 'ul', 'ol', 'dl', 'dt', 'dd', 'blockquote', 'pre',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'table', 'thead', 'tbody', 'figcaption', 'figure', 'hr',
  'center', 'address', 'td', 'th', 'body', 'html', 'details', 'summary', 'caption',
]);

function htmlToText(html) {
  let s = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|object|canvas|select|button|textarea|math|video|audio|map)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<head\b[\s\S]*?<\/head\s*>/i, ' ');

  const variants = [
    () => removeFlaggedBlocks(['nav', 'header', 'footer', 'aside', 'form', 'dialog'].reduce(removeBalanced, s)),
    () => ['nav', 'footer', 'aside'].reduce(removeBalanced, s), // e.g. pages wrapped in one <form>
    () => s,
  ];
  let text = '';
  for (const make of variants) {
    text = render(pickContainer(make()));
    if (countWords(text) >= MIN_WORDS) break;
  }
  return trimTrailingChrome(text);
}

/** Drop the run of short lines (share links, tags, "previous post") after the last real paragraph. */
function trimTrailingChrome(text) {
  const lines = text.split('\n');
  while (lines.length > 1) {
    const last = lines[lines.length - 1];
    if (last.trim() && (countWords(last) >= 8 && /[.!?:"”’)]$/.test(last.trim()))) break;
    lines.pop();
  }
  return lines.join('\n').trim();
}

function render(html) {
  // Source line breaks are just whitespace in HTML, except inside <pre>.
  const pres = [];
  const s = html
    .replace(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi, (m, body) => `\n\n\u0000${pres.push(body.replace(/<[^>]*>/g, '')) - 1}\u0000\n\n`)
    .replace(/\s+/g, ' ')
    .replace(/\u0000(\d+)\u0000/g, (m, i) => pres[Number(i)])
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(TAG_RE, (m, close, name) => (BLOCK_TAGS.has(name.toLowerCase()) ? '\n\n' : ''))
    .replace(/<[^>]*>/g, '');
  return tidy(decodeEntities(s));
}

function tidy(s) {
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/[   ]/g, ' ')
    .replace(/[​﻿]/g, '')
    .split('\n')
    .map((l) => l.replace(/[ \t\f\v]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stripGutenberg(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let start = lines.findIndex((l) => /^\s*\*{3}\s*START OF (THE |THIS )?PROJECT GUTENBERG/i.test(l));
  let end = lines.findIndex((l) => /^\s*\*{3}\s*END OF (THE |THIS )?PROJECT GUTENBERG/i.test(l));
  if (start < 0) start = lines.findIndex((l) => /\*END\*THE SMALL PRINT/i.test(l));
  if (end < 0) end = lines.findIndex((l) => /^\s*End of (the )?Project Gutenberg/i.test(l));
  let body = lines.slice(start + 1, end > start ? end : undefined);
  // Drop producer credits and transcriber boilerplate right after the header.
  let i = 0;
  while (i < body.length && i < 40) {
    if (/^\s*(Produced by|E-?text prepared by|Transcribed (from|by)|This (e-?text|ebook) was|Updated editions|\[?Transcriber)/i.test(body[i])) {
      while (i < body.length && body[i].trim()) body[i++] = '';
    }
    i++;
  }
  // Paragraphs are hard-wrapped at ~70 columns; join them back into lines.
  let paras = body
    .join('\n')
    .split(/\n\s*\n/)
    .map((p) => p.split('\n').map((l) => l.trim()).filter(Boolean).join(' '))
    .filter((p) => p && !/^\[(Illustration|Frontispiece)[^\]]*\]$/i.test(p));
  // Skip title pages and tables of contents: start at the last "Chapter I" heading
  // found in the first quarter of the book (the first one is usually the contents list).
  const firstChapter = /^(chapter|chap\.)\s+(i|1|one|the first)\b[^a-z]{0,3}($|\s)/i;
  let startAt = -1;
  const limit = Math.floor(paras.length / 4);
  for (let j = 0; j < limit; j++) if (firstChapter.test(paras[j])) startAt = j;
  if (startAt > 0) paras = paras.slice(startAt);
  return paras
    .join('\n\n')
    .replace(/\[Illustration[^\]]*\]/gi, '')
    .replace(/_([^_\n]+)_/g, '$1'); // _italics_ markers
}

function capWords(text, max) {
  const out = [];
  let n = 0;
  for (const line of text.split('\n')) {
    const words = countWords(line);
    if (n + words <= max) {
      out.push(line);
      n += words;
      continue;
    }
    // Truncate this line at the remaining word budget.
    let budget = max - n;
    const re = /[A-Za-zÀ-ɏ0-9]+(?:['’][A-Za-z]+)?/g;
    let m;
    let cut = 0;
    while (budget > 0 && (m = re.exec(line))) { cut = m.index + m[0].length; budget--; }
    if (cut > 0) out.push(line.slice(0, cut));
    break;
  }
  return out.join('\n').trim();
}

function looksLikeHtml(contentType, text) {
  if (/html|xml/i.test(contentType)) return true;
  if (/text\/plain|markdown/i.test(contentType)) return false;
  return /^\s*(<!doctype html|<html|<head|<body)/i.test(text);
}

function extract(raw, contentType) {
  let text;
  if (/\*{3}\s*START OF (THE |THIS )?PROJECT GUTENBERG/i.test(raw.slice(0, 50_000))) {
    text = stripGutenberg(raw);
  } else if (looksLikeHtml(contentType, raw)) {
    text = htmlToText(raw);
  } else {
    text = tidy(raw); // plain text and Markdown pass through
  }
  return capWords(text, MAX_WORDS);
}

// ---------------------------------------------------------------- main

function rawPath(id) {
  return new URL(`${id}.raw`, RAW_DIR);
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  mkdirSync(RAW_DIR, { recursive: true });
  const entries = readManifest().filter((e) => !only || only.has(e.id));
  if (only && entries.length === 0) {
    console.error('No manifest entries match --only.');
    process.exit(2);
  }
  const failed = [];
  let fetched = 0;
  let skipped = 0;
  let totalWords = 0;
  const hashes = new Map();

  for (const [n, e] of entries.entries()) {
    const out = new URL(`${e.id}.txt`, OUT_DIR);
    const tag = `[${String(n + 1).padStart(3)}/${entries.length}] ${e.id}`;
    if (!only && !reextract && existsSync(out)) {
      skipped++;
      const t = readFileSync(out, 'utf8');
      totalWords += countWords(t);
      hashes.set(createHash('sha256').update(t).digest('hex'), e.id);
      continue;
    }
    try {
      let raw;
      let contentType;
      const rp = rawPath(e.id);
      if (reextract) {
        if (!existsSync(rp)) throw new Error('no raw download cached; run without --reextract');
        const stored = readFileSync(rp);
        const nl = stored.indexOf(10);
        ({ contentType } = JSON.parse(stored.subarray(0, nl).toString('utf8')));
        raw = decode(stored.subarray(nl + 1), contentType);
      } else {
        const dl = await download(e.url);
        contentType = dl.contentType;
        raw = decode(dl.buf, contentType);
        // First line: JSON metadata (content type, final URL after redirects); then the raw bytes.
        const meta = JSON.stringify({ contentType, finalUrl: dl.finalUrl, fetched: new Date().toISOString() });
        writeFileSync(rp, Buffer.concat([Buffer.from(meta + '\n'), dl.buf]));
      }
      const text = extract(raw, contentType);
      const words = countWords(text);
      if (words < MIN_WORDS) {
        if (existsSync(out)) unlinkSync(out);
        throw new Error(`only ${words} words extracted`);
      }
      const hash = createHash('sha256').update(text).digest('hex');
      if (hashes.has(hash)) throw new Error(`same text as ${hashes.get(hash)}`);
      hashes.set(hash, e.id);
      writeFileSync(out, text + '\n');
      fetched++;
      totalWords += words;
      console.log(`${tag}  ok  ${words} words`);
    } catch (err) {
      const reason = err?.name === 'TimeoutError' ? `timed out after ${TIMEOUT_MS / 1000}s` : (err?.message ?? String(err));
      failed.push({ id: e.id, reason });
      console.log(`${tag}  FAILED  ${reason}`);
    }
  }

  // Report cached files that are no longer in the manifest.
  if (!only) {
    const ids = new Set(entries.map((e) => e.id));
    const stale = readdirSync(OUT_DIR).filter((f) => f.endsWith('.txt') && !ids.has(f.slice(0, -4)));
    if (stale.length) console.log(`\nNote: ${stale.length} cached file(s) not in the manifest: ${stale.join(', ')}`);
  }

  console.log(`\n${fetched} ${reextract ? 're-extracted' : 'fetched'}, ${skipped} already cached, ${failed.length} failed. Cache holds ~${totalWords.toLocaleString('en')} words for these entries.`);
  if (failed.length) {
    console.log('Failed ids:');
    for (const f of failed) console.log(`  ${f.id}\t${f.reason}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
