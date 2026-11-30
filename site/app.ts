import { buildRewritePrompt } from '../src/core/deslop-prompt.js';
import { lint } from '../src/core/linter.js';
import type { Finding, LintResult } from '../src/core/types.js';
import { bandWords, copyCanvas, renderCard } from '../src/browser/card.js';
import { CARD_WATERMARK, CHROME_STORE_URL, REPO_URL, WAITLIST_FORM_ACTION } from '../src/browser/config.js';
import { renderMarked } from '../src/browser/marks.js';
import { capitalize, summarizeFindings, timesText } from '../src/browser/summary.js';
import { SAMPLE_POST } from './sample.js';

const DEBOUNCE_MS = 140;
const ANNOUNCE_MS = 900;
const CONFIRM_MS = 2200;

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}

const draft = $<HTMLTextAreaElement>('draft');
const rewrite = $<HTMLTextAreaElement>('rewrite');
const compareToggle = $<HTMLButtonElement>('compare-toggle');
const compareBox = $('compare-box');
const results = $('results');
const empty = $('empty');
const announce = $('announce');
const marked = $('marked');
const markedAfter = $('marked-after');
const markedAfterBlock = $('marked-after-block');
const why = $('why');
const tells = $<HTMLUListElement>('tells');
const noTells = $('no-tells');
const tellsAfterBlock = $('tells-after-block');
const tellsAfter = $<HTMLUListElement>('tells-after');
const noTellsAfter = $('no-tells-after');
const copyPrompt = $<HTMLButtonElement>('copy-prompt');
const copyImage = $<HTMLButtonElement>('copy-image');
const copyImageHint = $('copy-image-hint');
const preview = $('card-preview');
const previewImage = $<HTMLImageElement>('card-preview-image');

interface State {
  before: { text: string; result: LintResult } | null;
  after: { text: string; result: LintResult } | null;
}
const state: State = { before: null, after: null };

const DEFAULT_WHY = 'Tap or hover an underline to see why it was flagged.';

/* ---------- Rendering ---------- */

function renderScore(prefix: 'score-before' | 'score-after', result: LintResult): void {
  const card = $(prefix);
  card.classList.remove('band-clean', 'band-mixed', 'band-sloppy');
  card.classList.add(`band-${result.score.band}`);
  $(`${prefix}-value`).textContent = String(result.score.value);
  $(`${prefix}-band`).textContent = bandWords(result.score.band);
}

function renderTells(list: HTMLUListElement, none: HTMLElement, result: LintResult): void {
  const items = summarizeFindings(result.findings, result.score.byRule);
  const fragment = document.createDocumentFragment();
  for (const t of items) {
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
    const explanation = document.createElement('p');
    explanation.className = 'tell-why';
    explanation.textContent = t.explanation;
    li.append(head, explanation);
    fragment.appendChild(li);
  }
  list.replaceChildren(fragment);
  none.hidden = items.length > 0;
}

function prepareMarks(container: HTMLElement): void {
  for (const mark of container.querySelectorAll('mark')) mark.tabIndex = 0;
}

function showWhy(mark: HTMLElement | null): void {
  for (const m of document.querySelectorAll('mark.active')) m.classList.remove('active');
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

function describeForScreenReader(): string {
  const { before, after } = state;
  if (!before) return '';
  const b = before.result.score;
  const kinds = summarizeFindings(before.result.findings).length;
  const found = kinds === 0 ? 'No tells found.' : `${kinds} ${kinds === 1 ? 'kind' : 'kinds'} of tell found.`;
  if (after) {
    const a = after.result.score;
    return `Slop score before ${b.value}, after ${a.value} out of 100. The rewrite: ${bandWords(a.band)}.`;
  }
  return `Slop score ${b.value} out of 100. ${bandWords(b.band)}. ${found}`;
}

let announceTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleAnnouncement(): void {
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => {
    const text = describeForScreenReader();
    if (announce.textContent !== text) announce.textContent = text;
  }, ANNOUNCE_MS);
}

function update(): void {
  const text = draft.value;
  if (text.trim() === '') {
    state.before = null;
    state.after = null;
    results.hidden = true;
    empty.hidden = false;
    announce.textContent = '';
    return;
  }
  const beforeResult = lint(text);
  state.before = { text, result: beforeResult };
  const comparing = !compareBox.hidden && rewrite.value.trim() !== '';
  state.after = comparing ? { text: rewrite.value, result: lint(rewrite.value) } : null;

  empty.hidden = true;
  results.hidden = false;

  renderScore('score-before', beforeResult);
  $('score-before-kicker').textContent = state.after ? 'Before' : 'Slop score';
  $('score-after').hidden = !state.after;
  $('score-arrow').hidden = !state.after;
  if (state.after) renderScore('score-after', state.after.result);
  $('low-confidence').hidden = !(beforeResult.score.lowConfidence || state.after?.result.score.lowConfidence);

  renderMarked(marked, text, beforeResult.findings);
  prepareMarks(marked);
  renderTells(tells, noTells, beforeResult);

  markedAfterBlock.hidden = !state.after;
  tellsAfterBlock.hidden = !state.after;
  if (state.after) {
    renderMarked(markedAfter, state.after.text, state.after.result.findings);
    prepareMarks(markedAfter);
    renderTells(tellsAfter, noTellsAfter, state.after.result);
  }
  showWhy(null);

  copyPrompt.disabled = beforeResult.findings.length === 0;
  copyImageHint.textContent = state.after
    ? 'A before and after card you can share'
    : 'A card you can share, with the tells underlined';
  preview.hidden = true;
  $('prompt-fallback').hidden = true;
  scheduleAnnouncement();
}

let timer: ReturnType<typeof setTimeout> | undefined;
function scheduleUpdate(): void {
  clearTimeout(timer);
  timer = setTimeout(update, DEBOUNCE_MS);
}

/* ---------- Clipboard ---------- */

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older browsers, or the page is not focused: fall back to a hidden selection.
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.className = 'visually-hidden';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

function confirm(button: HTMLButtonElement, message: string): void {
  const original = button.dataset.label ?? button.textContent ?? '';
  button.dataset.label = original;
  button.textContent = message;
  announce.textContent = message;
  setTimeout(() => {
    button.textContent = original;
  }, CONFIRM_MS);
}

function sideOf(entry: { text: string; result: LintResult }): { text: string; score: number; band: string; findings: Finding[] } {
  return { text: entry.text, score: entry.result.score.value, band: entry.result.score.band, findings: entry.result.findings };
}

/* ---------- Wiring ---------- */

draft.addEventListener('input', scheduleUpdate);
rewrite.addEventListener('input', scheduleUpdate);

$('example').addEventListener('click', () => {
  draft.value = SAMPLE_POST;
  // No focus move: on a phone it would open the keyboard over the result.
  draft.scrollTop = 0;
  update();
  // Bring the score into view when it starts below the fold (phones, mostly).
  const top = results.getBoundingClientRect().top;
  if (top > window.innerHeight * 0.8) {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollBy({ top: top - 16, behavior: reduce ? 'auto' : 'smooth' });
  }
});

compareToggle.addEventListener('click', () => {
  const open = compareBox.hidden;
  compareBox.hidden = !open;
  compareToggle.setAttribute('aria-expanded', String(open));
  compareToggle.textContent = open ? 'Hide the rewrite' : 'Compare with a rewrite';
  if (open) rewrite.focus();
  update();
});

for (const container of [marked, markedAfter]) {
  const pick = (event: Event) => {
    const target = event.target instanceof Element ? event.target.closest('mark') : null;
    if (target instanceof HTMLElement) showWhy(target);
  };
  container.addEventListener('mouseover', pick);
  container.addEventListener('focusin', pick);
  container.addEventListener('click', pick);
}

copyPrompt.addEventListener('click', async () => {
  if (!state.before) return;
  const prompt = buildRewritePrompt(state.before.text, state.before.result.findings);
  if (!prompt) return;
  const ok = await copyText(prompt);
  const fallback = $('prompt-fallback');
  fallback.hidden = ok;
  if (!ok) {
    const area = $<HTMLTextAreaElement>('prompt-text');
    area.value = prompt;
    area.focus();
    area.select();
  }
  confirm(copyPrompt, ok ? 'Prompt copied' : 'Copy it from the box below');
});

copyImage.addEventListener('click', async () => {
  if (!state.before) return;
  const canvas = renderCard({
    before: sideOf(state.before),
    ...(state.after ? { after: sideOf(state.after) } : {}),
    watermark: CARD_WATERMARK,
  });
  previewImage.src = canvas.toDataURL('image/png');
  previewImage.alt = state.after
    ? `Result card: slop score ${state.before.result.score.value} before, ${state.after.result.score.value} after.`
    : `Result card: slop score ${state.before.result.score.value} out of 100.`;
  preview.hidden = false;
  try {
    const how = await copyCanvas(canvas);
    confirm(copyImage, how === 'copied' ? 'Image copied' : 'Image downloaded');
    $('card-preview-caption').textContent =
      how === 'copied'
        ? 'Copied. Paste it into your post. On a phone, you can also press and hold it to save.'
        : 'Saved to your downloads. On a phone, press and hold it to save.';
  } catch {
    confirm(copyImage, 'Could not copy');
  }
});

/* ---------- Launch settings ---------- */

const chrome = $<HTMLAnchorElement>('chrome');
if (CHROME_STORE_URL) {
  chrome.href = CHROME_STORE_URL;
  chrome.rel = 'noopener';
  chrome.removeAttribute('aria-disabled');
  chrome.removeAttribute('role');
  chrome.textContent = 'Add to Chrome';
}

const waitlist = $<HTMLFormElement>('waitlist');
if (WAITLIST_FORM_ACTION) {
  waitlist.action = WAITLIST_FORM_ACTION;
  for (const control of waitlist.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button')) {
    control.disabled = false;
  }
  $('waitlist-note').textContent = 'One email when Pro is ready. Nothing else.';
} else {
  waitlist.addEventListener('submit', (event) => event.preventDefault());
}

const repo = $<HTMLAnchorElement>('repo');
if (REPO_URL) {
  repo.href = REPO_URL;
  repo.rel = 'noopener';
  repo.hidden = false;
}

// A draft restored by the browser (back button, reload) gets scored straight away.
if (draft.value.trim() !== '') update();
