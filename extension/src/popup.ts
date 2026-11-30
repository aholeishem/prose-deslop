/// <reference types="chrome" />
/**
 * The toolbar popup: a small paste-and-score box for text that is not in a
 * chatbot, the on/off switch for the current site, the feedback export and
 * clear, and the waitlist link. Same engine and look as the web page.
 */

import { buildRewritePrompt } from '../../src/core/deslop-prompt.js';
import { lint } from '../../src/core/linter.js';
import type { LintResult } from '../../src/core/types.js';
import { bandWords, copyCanvas, renderCard } from '../../src/browser/card.js';
import { CARD_WATERMARK, SITE_URL } from '../../src/browser/config.js';
import { renderMarked } from '../../src/browser/marks.js';
import { capitalize, summarizeFindings, timesText } from '../../src/browser/summary.js';
import { siteForHost } from './adapters.js';
import { copyText } from './clipboard.js';
import { toJsonl } from './record.js';
import { clearFeedback, readFeedback, readSiteOn, writeSiteOn } from './settings.js';

const DEBOUNCE_MS = 140;
const CONFIRM_MS = 2200;

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}

const draft = $<HTMLTextAreaElement>('draft');
const results = $('results');
const empty = $('empty');
const marked = $('marked');
const why = $('why');
const tells = $<HTMLUListElement>('tells');
const noTells = $('no-tells');
const copyPrompt = $<HTMLButtonElement>('copy-prompt');
const copyImage = $<HTMLButtonElement>('copy-image');
const announce = $('announce');

let current: { text: string; result: LintResult } | null = null;
const DEFAULT_WHY = 'Hover an underline to see why it was flagged.';

function update(): void {
  const text = draft.value;
  if (text.trim() === '') {
    current = null;
    results.hidden = true;
    empty.hidden = false;
    return;
  }
  const result = lint(text);
  current = { text, result };
  empty.hidden = true;
  results.hidden = false;

  const score = $('score');
  score.className = `score-row band-${result.score.band}`;
  $('score-value').textContent = String(result.score.value);
  $('score-band').textContent = bandWords(result.score.band);
  $('low-confidence').hidden = !result.score.lowConfidence;

  renderMarked(marked, text, result.findings);
  for (const mark of marked.querySelectorAll('mark')) mark.tabIndex = 0;
  why.textContent = DEFAULT_WHY;

  const items = summarizeFindings(result.findings, result.score.byRule);
  tells.replaceChildren(
    ...items.map((t) => {
      const li = document.createElement('li');
      const head = document.createElement('div');
      head.className = 'tell-head';
      const dot = document.createElement('span');
      dot.className = `tell-dot ${t.severity}`;
      dot.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.className = 'tell-label';
      label.textContent = capitalize(t.label);
      const count = document.createElement('span');
      count.className = 'tell-count';
      count.textContent = t.notes.length > 0 ? t.notes.join('; ') : timesText(t.count);
      head.append(dot, label, count);
      const p = document.createElement('p');
      p.className = 'tell-why';
      p.textContent = t.explanation;
      li.append(head, p);
      return li;
    }),
  );
  noTells.hidden = items.length > 0;
  copyPrompt.disabled = result.findings.length === 0;
  $('prompt-fallback').hidden = true;
  announce.textContent = `Slop score ${result.score.value} out of 100. ${bandWords(result.score.band)}.`;
}

let timer: ReturnType<typeof setTimeout> | undefined;
draft.addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(update, DEBOUNCE_MS);
});

function showWhy(mark: HTMLElement | null): void {
  for (const m of marked.querySelectorAll('mark.active')) m.classList.remove('active');
  if (!mark) {
    why.textContent = DEFAULT_WHY;
    return;
  }
  mark.classList.add('active');
  const fragment = document.createDocumentFragment();
  (mark.title || '').split('\n').forEach((line, i) => {
    if (i > 0) fragment.appendChild(document.createElement('br'));
    const colon = line.indexOf(': ');
    const strong = document.createElement('strong');
    strong.textContent = capitalize(colon >= 0 ? line.slice(0, colon) : line);
    fragment.appendChild(strong);
    if (colon >= 0) fragment.appendChild(document.createTextNode(`: ${line.slice(colon + 2)}`));
  });
  why.replaceChildren(fragment);
}

const pick = (event: Event) => {
  const target = event.target instanceof Element ? event.target.closest('mark') : null;
  if (target instanceof HTMLElement) showWhy(target);
};
marked.addEventListener('mouseover', pick);
marked.addEventListener('focusin', pick);
marked.addEventListener('click', pick);

function flash(button: HTMLButtonElement, message: string): void {
  const original = button.dataset.label ?? button.textContent ?? '';
  button.dataset.label = original;
  button.textContent = message;
  announce.textContent = message;
  setTimeout(() => {
    button.textContent = original;
  }, CONFIRM_MS);
}

copyPrompt.addEventListener('click', async () => {
  if (!current) return;
  const prompt = buildRewritePrompt(current.text, current.result.findings);
  if (!prompt) return;
  const ok = await copyText(prompt);
  $('prompt-fallback').hidden = ok;
  if (!ok) {
    const area = $<HTMLTextAreaElement>('prompt-text');
    area.value = prompt;
    area.focus();
    area.select();
  }
  flash(copyPrompt, ok ? 'Prompt copied' : 'Copy it from the box below');
});

copyImage.addEventListener('click', async () => {
  if (!current) return;
  const { text, result } = current;
  const canvas = renderCard({
    before: { text, score: result.score.value, band: result.score.band, findings: result.findings },
    watermark: CARD_WATERMARK,
  });
  try {
    const how = await copyCanvas(canvas);
    flash(copyImage, how === 'copied' ? 'Image copied' : 'Image downloaded');
  } catch {
    flash(copyImage, 'Could not copy');
  }
});

/* ---------- The on/off switch for the current site ---------- */

async function activeHost(): Promise<string | null> {
  const tabs = (globalThis as { chrome?: typeof chrome }).chrome?.tabs;
  if (!tabs?.query) return null;
  try {
    const [tab] = await tabs.query({ active: true, currentWindow: true });
    // The URL is only visible for the three chat sites (host permissions), which is all we need.
    return tab?.url ? new URL(tab.url).hostname : null;
  } catch {
    return null;
  }
}

async function setUpSwitch(): Promise<void> {
  const hostname = await activeHost();
  const site = hostname ? siteForHost(hostname) : null;
  const note = $('site-note');
  if (!site) {
    note.textContent = 'Open ChatGPT, Gemini or Claude to see underlines on their replies.';
    note.hidden = false;
    return;
  }
  const box = $<HTMLInputElement>('site-on');
  const label = $('site-label');
  const show = (on: boolean) => {
    box.checked = on;
    label.textContent = on ? `On for ${site.name}` : `Off for ${site.name}`;
  };
  show(await readSiteOn(site.host));
  $('site-switch').hidden = false;
  box.addEventListener('change', () => {
    show(box.checked);
    void writeSiteOn(site.host, box.checked);
  });
}

/* ---------- Feedback export ---------- */

$('export').addEventListener('click', async () => {
  const records = await readFeedback();
  const note = $('export-note');
  if (records.length === 0) {
    note.textContent = 'Nothing saved yet. Use the thumbs after a rewrite.';
    return;
  }
  const blob = new Blob([toJsonl(records)], { type: 'application/x-ndjson' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `deslop-feedback-${new Date().toISOString().slice(0, 10)}.jsonl`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  note.textContent = `${records.length} ${records.length === 1 ? 'record' : 'records'} exported.`;
});

/* ---------- Clearing feedback, after an inline confirmation ---------- */

const clearButton = $<HTMLButtonElement>('clear');
const clearConfirm = $('clear-confirm');

function closeConfirm(): void {
  clearConfirm.hidden = true;
  clearButton.hidden = false;
}

clearButton.addEventListener('click', async () => {
  const note = $('export-note');
  const count = (await readFeedback()).length;
  if (count === 0) {
    note.textContent = 'No saved ratings to clear.';
    return;
  }
  note.textContent = '';
  $('clear-question').textContent = `Delete ${count === 1 ? 'the 1 saved rating' : `all ${count} saved ratings`}? This cannot be undone.`;
  clearButton.hidden = true;
  clearConfirm.hidden = false;
  $<HTMLButtonElement>('clear-no').focus();
});

$('clear-no').addEventListener('click', () => {
  closeConfirm();
  clearButton.focus();
});

$('clear-yes').addEventListener('click', async () => {
  const removed = await clearFeedback();
  closeConfirm();
  clearButton.focus();
  $('export-note').textContent = `${removed} ${removed === 1 ? 'rating' : 'ratings'} deleted.`;
});

/* ---------- Waitlist link ---------- */

if (SITE_URL) {
  const link = $<HTMLAnchorElement>('waitlist');
  link.href = SITE_URL;
  link.hidden = false;
}

void setUpSwitch();
