/**
 * The pill under each reply, the hover tooltip and the "can't read this page"
 * notice. Each lives in its own shadow root so the chat's styles cannot reach
 * in and ours cannot leak out. Styles go in through constructed stylesheets,
 * which a page's Content-Security-Policy does not block.
 */

import { bandWords } from '../../src/browser/card.js';
import { capitalize } from '../../src/browser/summary.js';

export type Theme = 'light' | 'dark';

/** Parse "rgb(r, g, b)" / "rgba(...)" and say whether it is a light colour. */
export function isLightColor(css: string): boolean | null {
  const m = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(css);
  if (!m) return null;
  const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4;
}

/** Light text means a dark background. Reads the reply's own text colour, which every site sets. */
export function themeOf(el: Element): Theme {
  const light = isLightColor(getComputedStyle(el).color);
  return light ? 'dark' : 'light';
}

const TOKENS = `
:host {
  --ink: #1c1a17; --muted: #5f5a52; --line: #e2ddd2; --panel: #ffffff; --soft: #f4f1ea;
  --accent: #1c1a17; --accent-ink: #fbfaf7; --focus: #2563eb;
  --error: #b93c0b; --warn: #946006; --clean: #2a7048;
  --shadow: 0 1px 2px rgba(28, 26, 23, 0.06), 0 4px 14px rgba(28, 26, 23, 0.06);
  --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
}
:host([data-theme="dark"]) {
  --ink: #ede9e1; --muted: #a8a196; --line: #3a3732; --panel: #24221f; --soft: #2c2a26;
  --accent: #ede9e1; --accent-ink: #151412; --focus: #7aa7ff;
  --error: #f08a5d; --warn: #e0b04f; --clean: #6fcf97;
  --shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
}
`;

const PILL_CSS = `${TOKENS}
* { box-sizing: border-box; }
.wrap { font: 13px/1.35 var(--sans); color: var(--ink); text-align: left; }
[hidden] { display: none !important; }
.pill {
  display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px 10px;
  max-width: 100%; padding: 4px 4px 4px 12px; min-height: 34px;
  background: var(--panel); border: 1px solid var(--line); border-radius: 18px; box-shadow: var(--shadow);
}
.pill.quiet { background: transparent; border-color: transparent; box-shadow: none; padding-left: 2px; min-height: 0; color: var(--muted); }
.summary { display: inline-flex; align-items: center; gap: 7px; white-space: nowrap; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); flex: none; }
.dot.clean { background: var(--clean); } .dot.mixed { background: var(--warn); } .dot.sloppy { background: var(--error); }
.score { font-weight: 700; font-variant-numeric: tabular-nums; }
.score .arrow { color: var(--muted); font-weight: 400; margin: 0 3px; }
.band { color: var(--muted); }
.quiet .score { font-weight: 600; }
.buttons { display: inline-flex; align-items: center; gap: 4px; }
button {
  font: 600 13px/1 var(--sans); color: var(--ink); background: transparent; cursor: pointer;
  border: 1px solid var(--line); border-radius: 999px; padding: 7px 12px; min-height: 28px;
  display: inline-flex; align-items: center; gap: 6px;
}
button:hover { background: var(--soft); }
button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
button:disabled { opacity: 0.55; cursor: default; }
button.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
button.primary:hover { opacity: 0.9; }
button.icon { padding: 5px 8px; }
button.icon svg { width: 16px; height: 16px; display: block; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
button.icon[aria-pressed="true"] { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
.message { color: var(--muted); padding-right: 8px; }
.message strong { color: var(--ink); font-weight: 600; }
.confirm { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 2px 4px 2px 0; }
.confirm p { margin: 0; flex: 1 1 260px; }
.pill.form { display: block; width: min(100%, 560px); padding: 12px 14px; border-radius: 14px; }
.questions { display: flex; flex-direction: column; gap: 12px; margin: 0; }
.questions .field { display: flex; flex-direction: column; gap: 5px; }
.questions label { font-weight: 600; }
.questions .passage { color: var(--muted); font-size: 12px; }
.questions input {
  font: 13px/1.35 var(--sans); color: var(--ink); background: var(--soft);
  border: 1px solid var(--line); border-radius: 8px; padding: 7px 9px; width: 100%;
}
.questions input:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
.questions .privacy { margin: 0; color: var(--muted); font-size: 12px; }
.questions .actions { display: flex; flex-wrap: wrap; gap: 8px; }
.note { display: block; margin: 6px 0 0 4px; color: var(--muted); font-size: 12px; }
`;

const TOOLTIP_CSS = `${TOKENS}
.tip {
  max-width: 320px; padding: 9px 12px; border-radius: 10px;
  background: var(--panel); color: var(--ink); border: 1px solid var(--line); box-shadow: 0 6px 24px rgba(0,0,0,0.16);
  font: 13px/1.45 var(--sans);
}
.item + .item { margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--line); }
.label { font-weight: 650; display: flex; align-items: center; gap: 6px; }
.dot { width: 7px; height: 7px; border-radius: 50%; background: var(--warn); flex: none; }
.dot.error { background: var(--error); }
.pos { color: var(--muted); font-weight: 400; margin-left: auto; font-variant-numeric: tabular-nums; }
.detail { margin-top: 2px; }
.why { color: var(--muted); margin-top: 4px; font-size: 12px; }
`;

const NOTICE_CSS = `${TOKENS}
.notice {
  display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 14px; border-radius: 18px;
  background: var(--panel); color: var(--ink); border: 1px solid var(--line); box-shadow: 0 6px 24px rgba(0,0,0,0.14);
  font: 13px/1.35 var(--sans);
}
button { font: 600 13px/1 var(--sans); color: var(--muted); background: transparent; border: 0; cursor: pointer; padding: 6px 8px; border-radius: 8px; }
button:hover { color: var(--ink); }
`;

function sheetFor(root: ShadowRoot, css: string): void {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    root.adoptedStyleSheets = [sheet];
  } catch {
    const style = document.createElement('style');
    style.textContent = css;
    root.appendChild(style);
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function icon(paths: string[]): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}
const THUMB_UP = ['M7 10v11', 'M15 5.9 14 10h5.8a2 2 0 0 1 1.9 2.6l-2.3 7A2 2 0 0 1 17.5 21H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h3l4-8a3 3 0 0 1 4 3.9Z'];
const THUMB_DOWN = ['M17 14V3', 'M9 18.1 10 14H4.2a2 2 0 0 1-1.9-2.6l2.3-7A2 2 0 0 1 6.5 3H20a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-3l-4 8a3 3 0 0 1-4-3.9Z'];

/* ---------- Pill ---------- */

export interface PillView {
  kind: 'quiet' | 'score' | 'after';
  score: number;
  band: string;
  /** For "after": the score before the rewrite. */
  beforeScore?: number;
  /** Show the Deslop and Ask me buttons. */
  canDeslop: boolean;
  thumb?: 'up' | 'down' | null;
  /** A line under the pill. */
  note?: string;
  /** For "after": which version is on screen. */
  showing?: 'rewrite' | 'original';
}

export interface PillHandlers {
  deslop(): void;
  /** Ask the writer a few questions, then rewrite with the answers. */
  ask(): void;
  thumb(value: 'up' | 'down'): void;
  copyImage(): void;
  /** Switch between the rewrite and the original. */
  toggle(): void;
  /** Copy the rewrite's text. */
  copyText(): void;
}

/** What the pill is waiting on: a plain rewrite, the questions, or the rewrite with answers. */
export type Busy = null | 'deslop' | 'ask' | 'answers';

/** A question to show in the pill's form. */
export interface PillQuestion {
  id: number;
  question: string;
  /** The passage it is about, shown under the question. */
  passage: string;
}

export interface PillAnswer {
  id: number;
  question: string;
  /** What the person typed, trimmed. Empty when skipped. */
  answer: string;
}

export const ANSWERS_NOTE = 'Your answers are sent to the Deslop rewrite service with the reply.';
/** Longest answer the rewrite API accepts. */
const MAX_ANSWER_CHARS = 500;

const shorten = (s: string, max = 140) => {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

export class Pill {
  readonly host: HTMLElement;
  private readonly root: ShadowRoot;
  private readonly box: HTMLDivElement;
  private readonly noteLine: HTMLSpanElement;
  private view: PillView | null = null;
  private messageText = '';
  /** True while a question or form is drawn in the pill instead of the buttons. */
  private modal = false;
  private busy: Busy = null;
  /** The Ask me button as last drawn, to give focus back when the form closes. */
  private askButton: HTMLButtonElement | null = null;

  constructor(private readonly handlers: PillHandlers) {
    this.host = document.createElement('deslop-pill');
    // Inline so page rules aimed at children of the reply cannot add margins or hide it.
    // (Inline host styles beat :host rules, so the host's own box is set here.)
    this.host.style.cssText = 'all: initial; display: block; margin: 10px 0 6px;';
    this.root = this.host.attachShadow({ mode: 'closed' });
    sheetFor(this.root, PILL_CSS);
    const wrap = el('div', 'wrap');
    this.box = el('div', 'pill');
    this.box.setAttribute('role', 'group');
    this.box.setAttribute('aria-label', 'Deslop');
    this.noteLine = el('span', 'note');
    this.noteLine.hidden = true;
    wrap.append(this.box, this.noteLine);
    this.root.append(wrap);
  }

  setTheme(theme: Theme): void {
    if (this.host.getAttribute('data-theme') !== theme) this.host.setAttribute('data-theme', theme);
  }

  render(view: PillView): void {
    this.view = view;
    this.draw();
  }

  /** A status line inside the pill; empty clears it. */
  message(text: string): void {
    this.messageText = text;
    this.draw();
  }

  setBusy(busy: Busy): void {
    this.busy = busy;
    this.draw();
  }

  /** Ask the one-time question inside the pill. */
  confirm(question: string): Promise<boolean> {
    return new Promise((resolve) => {
      this.modal = true;
      let done = false;
      const finish = (ok: boolean) => {
        if (done) return;
        done = true;
        this.modal = false;
        this.draw();
        resolve(ok);
      };
      this.box.className = 'pill';
      const wrap = el('div', 'confirm');
      wrap.setAttribute('role', 'alertdialog');
      const text = el('p', undefined, question);
      const yes = el('button', 'primary', 'Continue');
      const no = el('button', undefined, 'Cancel');
      yes.type = no.type = 'button';
      yes.addEventListener('click', () => finish(true));
      no.addEventListener('click', () => finish(false));
      wrap.append(text, yes, no);
      this.box.replaceChildren(wrap);
      yes.focus();
    });
  }

  /**
   * Show the questions as a small form inside the pill. Resolves with one
   * answer per question (empty when skipped), or null on Cancel or Escape.
   */
  askQuestions(questions: readonly PillQuestion[]): Promise<PillAnswer[] | null> {
    return new Promise((resolve) => {
      this.modal = true;
      let done = false;
      const finish = (answers: PillAnswer[] | null) => {
        if (done) return;
        done = true;
        this.modal = false;
        this.draw();
        if (answers === null) this.askButton?.focus();
        resolve(answers);
      };
      this.box.className = 'pill form';
      const form = el('form', 'questions');
      form.setAttribute('aria-label', 'Questions about this reply');
      const inputs = questions.map((q, i) => {
        const field = el('div', 'field');
        const id = `deslop-q-${i}`;
        const label = el('label', undefined, q.question);
        label.htmlFor = id;
        const input = el('input');
        input.type = 'text';
        input.id = id;
        input.maxLength = MAX_ANSWER_CHARS;
        input.autocomplete = 'off';
        const passage = el('span', 'passage', `About: "${shorten(q.passage)}"`);
        passage.id = `${id}-about`;
        input.setAttribute('aria-describedby', passage.id);
        field.append(label, input, passage);
        form.append(field);
        return input;
      });
      const privacy = el('p', 'privacy', ANSWERS_NOTE);
      const actions = el('div', 'actions');
      const go = el('button', 'primary', 'Rewrite with my answers');
      go.type = 'submit';
      const cancel = el('button', undefined, 'Cancel');
      cancel.type = 'button';
      actions.append(go, cancel);
      form.append(privacy, actions);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        finish(questions.map((q, i) => ({ id: q.id, question: q.question, answer: inputs[i]!.value.trim() })));
      });
      cancel.addEventListener('click', () => finish(null));
      form.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          finish(null);
        }
      });
      // Outside the shadow root a key press looks as if it came from the pill, not a text field,
      // and some chat pages move such typing into their own composer. Keep it in the form.
      for (const type of ['keydown', 'keyup', 'keypress'] as const) form.addEventListener(type, (e) => e.stopPropagation());
      this.box.replaceChildren(form);
      // Chat pages often pin their composer over the bottom of the page; keep the form clear of it.
      form.scrollIntoView({ block: 'center', behavior: 'smooth' });
      inputs[0]?.focus({ preventScroll: true });
    });
  }

  private draw(): void {
    const view = this.view;
    if (!view || this.modal) return;
    this.box.className = view.kind === 'quiet' ? 'pill quiet' : 'pill';
    const parts: Node[] = [];

    const summary = el('span', 'summary');
    const dot = el('span', `dot ${view.band}`);
    dot.setAttribute('aria-hidden', 'true');
    const score = el('span', 'score');
    if (view.kind === 'after' && view.beforeScore !== undefined) {
      const arrow = el('span', 'arrow', '→');
      arrow.setAttribute('aria-hidden', 'true');
      score.append(String(view.beforeScore), arrow, String(view.score));
      score.setAttribute('aria-label', `Slop score ${view.beforeScore} before, ${view.score} after`);
    } else {
      score.textContent = view.kind === 'quiet' ? `Slop score ${view.score}` : `Slop ${view.score}`;
    }
    summary.append(dot, score);
    if (view.kind !== 'quiet') summary.append(el('span', 'band', bandWords(view.band)));
    else summary.title = bandWords(view.band);
    parts.push(summary);

    const buttons = el('span', 'buttons');
    this.askButton = null;
    if (view.kind === 'after') {
      const up = el('button', 'icon');
      up.type = 'button';
      up.append(icon(THUMB_UP));
      up.setAttribute('aria-label', 'The rewrite is better');
      up.title = 'The rewrite is better';
      up.setAttribute('aria-pressed', String(view.thumb === 'up'));
      up.addEventListener('click', () => this.handlers.thumb('up'));
      const down = el('button', 'icon');
      down.type = 'button';
      down.append(icon(THUMB_DOWN));
      down.setAttribute('aria-label', 'The rewrite is not better');
      down.title = 'The rewrite is not better';
      down.setAttribute('aria-pressed', String(view.thumb === 'down'));
      down.addEventListener('click', () => this.handlers.thumb('down'));
      const toggle = el('button', undefined, view.showing === 'original' ? 'Show rewrite' : 'Show original');
      toggle.type = 'button';
      toggle.addEventListener('click', () => this.handlers.toggle());
      const copy = el('button', undefined, 'Copy');
      copy.type = 'button';
      copy.title = 'Copy the rewrite';
      copy.addEventListener('click', () => this.handlers.copyText());
      const image = el('button', undefined, 'Copy as image');
      image.type = 'button';
      image.addEventListener('click', () => this.handlers.copyImage());
      buttons.append(toggle, copy, up, down, image);
    }
    if (view.canDeslop && view.kind !== 'quiet') {
      const go = el('button', 'primary', this.busy === 'deslop' ? 'Rewriting…' : 'Deslop');
      go.type = 'button';
      go.disabled = this.busy !== null;
      go.title = 'Rewrite this reply without these habits, right here';
      go.addEventListener('click', () => this.handlers.deslop());
      const askLabel = this.busy === 'ask' ? 'Finding questions…' : this.busy === 'answers' ? 'Rewriting…' : 'Ask me';
      const ask = el('button', undefined, askLabel);
      ask.type = 'button';
      ask.disabled = this.busy !== null;
      ask.title = 'Answer a few questions about the vague parts, then rewrite with your answers';
      ask.addEventListener('click', () => this.handlers.ask());
      buttons.append(go, ask);
      this.askButton = ask;
    }
    if (buttons.childNodes.length > 0) parts.push(buttons);

    if (this.messageText) {
      const msg = el('span', 'message', this.messageText);
      msg.setAttribute('role', 'status');
      parts.push(msg);
    }
    this.box.replaceChildren(...parts);
    this.noteLine.textContent = view.note ?? '';
    this.noteLine.hidden = !view.note;
  }
}

/* ---------- Tooltip ---------- */

export interface TipItem {
  label: string;
  /** "2 of 5" when the finding covers several passages and this is one of them. */
  position?: string;
  /** What is wrong with this passage and what to do: the finding's own message. */
  detail: string;
  /** Why the habit reads as machine-made. Shown the first time a rule comes up, then left out. */
  explanation?: string;
  severity: 'error' | 'warn';
}

export class Tooltip {
  private readonly host: HTMLElement;
  private readonly box: HTMLDivElement;
  private key = '';

  constructor() {
    this.host = document.createElement('deslop-tooltip');
    // `hidden` would lose to the inline `all: initial`, so visibility is the display value set here.
    this.host.style.cssText = 'all: initial; position: fixed; top: 0; left: 0; z-index: 2147483646; pointer-events: none; display: none;';
    const root = this.host.attachShadow({ mode: 'closed' });
    sheetFor(root, TOOLTIP_CSS);
    this.box = el('div', 'tip');
    this.box.setAttribute('role', 'tooltip');
    root.append(this.box);
  }

  show(items: TipItem[], anchor: DOMRect, theme: Theme): void {
    if (!this.host.isConnected) document.documentElement.appendChild(this.host);
    this.host.setAttribute('data-theme', theme);
    const key = items.map((i) => `${i.label}|${i.position ?? ''}|${i.detail}|${i.explanation ? 1 : 0}`).join('\n');
    if (key !== this.key) {
      this.key = key;
      this.box.replaceChildren(
        ...items.map((item) => {
          const row = el('div', 'item');
          const label = el('div', 'label');
          label.append(el('span', `dot ${item.severity}`), capitalize(item.label));
          if (item.position) label.append(el('span', 'pos', item.position));
          row.append(label, el('div', 'detail', item.detail));
          if (item.explanation) row.append(el('div', 'why', item.explanation));
          return row;
        }),
      );
    }
    this.host.style.display = 'block';
    const width = Math.min(320, window.innerWidth - 16);
    const left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8));
    const height = this.box.getBoundingClientRect().height || 60;
    const below = anchor.bottom + 8;
    const top = below + height > window.innerHeight - 8 ? Math.max(8, anchor.top - height - 8) : below;
    this.host.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  hide(): void {
    this.host.style.display = 'none';
    this.key = '';
  }

  remove(): void {
    this.host.remove();
    this.key = '';
  }
}

/* ---------- Layout notice ---------- */

export class Notice {
  private host: HTMLElement | null = null;
  private dismissed = false;

  show(text: string, theme: Theme): void {
    if (this.dismissed) return;
    if (!this.host) {
      this.host = document.createElement('deslop-notice');
      this.host.style.cssText = 'all: initial; position: fixed; right: 16px; bottom: 96px; z-index: 2147483645;';
      const root = this.host.attachShadow({ mode: 'closed' });
      sheetFor(root, NOTICE_CSS);
      const box = el('div', 'notice');
      box.setAttribute('role', 'status');
      const close = el('button', undefined, '✕');
      close.type = 'button';
      close.setAttribute('aria-label', 'Dismiss');
      close.addEventListener('click', () => {
        this.dismissed = true;
        this.hide();
      });
      box.append(el('span', 'text', text), close);
      root.append(box);
    }
    this.host.setAttribute('data-theme', theme);
    if (!this.host.isConnected) document.documentElement.appendChild(this.host);
  }

  hide(): void {
    this.host?.remove();
  }
}
