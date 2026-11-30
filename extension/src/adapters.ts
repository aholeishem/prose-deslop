/**
 * Everything Deslop knows about each chatbot's page, in one file. When a site
 * changes its markup, the repair should be a one-line change here.
 *
 * Sources:
 * - ChatGPT and Gemini: field notes written by agents that drove the real
 *   pages (extension/notes/dom-chatgpt.md, extension/notes/dom-gemini.md).
 *   Each selector below says whether the notes marked it "observed" or
 *   "inferred".
 * - Claude (claude.ai): UNVERIFIED. No field notes exist; the selectors are
 *   best knowledge and have not been checked against the live page. The self
 *   check below makes a wrong guess show "Deslop can't read this page layout
 *   yet" and makes the Deslop button copy instead of send, so it fails safe.
 */

import type { ExtractOptions } from './extract.js';

export type SiteId = 'chatgpt' | 'gemini' | 'claude';

export interface SiteAdapter {
  id: SiteId;
  /** The host the on/off switch is stored under. */
  host: string;
  /** Shown to people: "ChatGPT". */
  name: string;
  /** False while the selectors have not been checked against the live site. */
  verified: boolean;
  /** Assistant replies in page order: the element whose contents are the reply. Never user messages. */
  replies(doc: Document): HTMLElement[];
  /** True while this reply is still being written. `isLast` is whether it is the newest reply. */
  isStreaming(reply: HTMLElement, doc: Document, isLast: boolean): boolean;
  /** User messages in page order. */
  userTurns(doc: Document): HTMLElement[];
  /** The composer the person types into, or null when it cannot be found. */
  composer(doc: Document): HTMLElement | null;
  /** The send button, when there is one to click. */
  sendButton(doc: Document): HTMLElement | null;
  /** Site-specific extraction rules (widget chrome to drop, inline buttons to keep). */
  extractOptions: ExtractOptions;
  /** The pill goes right after this element. */
  pillAnchor(reply: HTMLElement): HTMLElement;
  /** True while the page shows a stop control (some reply is being written). */
  busy(doc: Document): boolean;
}

/* ---------- Shared helpers ---------- */

function all(doc: ParentNode, selector: string): HTMLElement[] {
  return [...doc.querySelectorAll<HTMLElement>(selector)];
}

function first(doc: ParentNode, selector: string): HTMLElement | null {
  return doc.querySelector<HTMLElement>(selector);
}

function asElement(node: { nodeType: number }): Element | null {
  return node.nodeType === 1 ? (node as unknown as Element) : null;
}

/** Drop elements nested inside another match, so a reply is never counted twice. */
function outermost(elements: HTMLElement[]): HTMLElement[] {
  return elements.filter((el) => !elements.some((other) => other !== el && other.contains(el)));
}

/** Not inside the composer form, so a pill can never land in the input area. */
function outsideComposer(elements: HTMLElement[], composer: HTMLElement | null): HTMLElement[] {
  if (!composer) return elements;
  return elements.filter((el) => !el.contains(composer) && !composer.contains(el));
}

/** The text of the user turn right before `reply`, or null when there is none. */
export function textOfTurnBefore(reply: HTMLElement, turns: HTMLElement[]): string | null {
  let found: HTMLElement | null = null;
  for (const turn of turns) {
    // DOCUMENT_POSITION_FOLLOWING (4): reply comes after the turn.
    if (turn.compareDocumentPosition(reply) & 4) found = turn;
    else break;
  }
  return found ? (found.textContent ?? '') : null;
}

/* ---------- ChatGPT (chatgpt.com) ---------- */

const CHATGPT = {
  // observed: the reply body; the last one in the document is the newest reply.
  reply: '[data-response-body]',
  // observed: the turn wrapper whose key ends in ":assistant" (user turns: ":user" is inferred).
  unit: '[data-content-search-unit-key]',
  // observed: wrapper with data-talvt-turn-state="complete" once the turn is done.
  turnState: '[data-talvt-turn-state]',
  // inferred: stop control while streaming (never confirmed mid-stream in the notes).
  stop: '[data-testid="stop-button"], button[aria-label*="Stop" i]',
  // inferred: user turns carry the ":user" unit key; the sr-only heading role is inferred too.
  user: '[data-content-search-unit-key$=":user"]',
  // inferred: the composer is a ProseMirror contenteditable (#prompt-textarea in earlier builds), inside a form.
  composer: '#prompt-textarea, form div.ProseMirror[contenteditable="true"], form [contenteditable="true"][role="textbox"], form textarea',
  // observed: a button named "Send" (disabled while empty); its selector is inferred.
  send: 'button[data-testid="send-button"], button[aria-label="Send"], button[aria-label="Send prompt"]',
  // observed: the "Writing" widget; its draft lives in a ProseMirror inside it.
  widget: '[data-client-defined-widget]',
  widgetDraft: '.ProseMirror',
};

/** True when `el` is part of a writing widget's chrome (its label, buttons, subject line), not the draft. */
function isWidgetChrome(el: Element): boolean {
  if (!el.closest(CHATGPT.widget)) return false;
  if (el.matches(CHATGPT.widget)) return false;
  if (el.closest(CHATGPT.widgetDraft)) return false;
  return el.querySelector(CHATGPT.widgetDraft) === null;
}

function chatgptComposer(doc: Document): HTMLElement | null {
  for (const el of all(doc, CHATGPT.composer)) {
    // The writing widget inside a reply is also a ProseMirror; never treat it as the composer.
    if (el.closest(CHATGPT.reply) || el.closest(CHATGPT.widget)) continue;
    if (el.matches('textarea[aria-label="Subject"]')) continue;
    return el;
  }
  return null;
}

const chatgpt: SiteAdapter = {
  id: 'chatgpt',
  host: 'chatgpt.com',
  name: 'ChatGPT',
  verified: true,
  replies(doc) {
    const bodies = all(doc, CHATGPT.reply).filter((el) => {
      const unit = el.closest(CHATGPT.unit);
      const key = unit?.getAttribute('data-content-search-unit-key');
      return key == null || key.endsWith(':assistant');
    });
    return outsideComposer(outermost(bodies), chatgptComposer(doc));
  },
  isStreaming(reply, doc, isLast) {
    const turn = reply.closest(CHATGPT.turnState);
    if (turn) return turn.getAttribute('data-talvt-turn-state') !== 'complete';
    // Without the turn wrapper, only the newest reply can be streaming.
    return isLast && first(doc, CHATGPT.stop) !== null;
  },
  userTurns(doc) {
    return all(doc, CHATGPT.user);
  },
  composer: chatgptComposer,
  sendButton(doc) {
    return first(doc, CHATGPT.send);
  },
  extractOptions: {
    skip(node) {
      const el = asElement(node);
      if (!el) return undefined;
      if (el.classList.contains('sr-only')) return true;
      if (isWidgetChrome(el)) return true;
      return undefined;
    },
  },
  pillAnchor(reply) {
    return reply;
  },
  busy(doc) {
    return first(doc, CHATGPT.stop) !== null;
  },
};

/* ---------- Gemini (gemini.google.com) ---------- */

const GEMINI = {
  // observed: one model-response per turn; it appears only once streaming starts.
  response: 'model-response',
  // observed: the rendered answer body.
  body: '.markdown',
  // observed: user messages are their own element.
  user: 'user-query',
  // observed: a document-level stop button exists while generating.
  stop: 'button[aria-label*="Stop"]',
  // observed: the action row ("Redo", "Copy", "Show more options") appears once the reply is done.
  copy: 'button[aria-label*="Copy"], button[mattooltip*="Copy"]',
  // observed: this selector found and focused the composer.
  composer: 'rich-textarea .ql-editor, [aria-label="Enter a prompt for Gemini"]',
  // inferred: no send button was ever observed; Enter submitted. These are guesses, with Enter as the fallback.
  send: 'button[aria-label="Send message"], button.send-button',
  // observed: widgets whose text is not part of the reply (notes section 8).
  drop: [
    'sources-carousel-inline',
    'source-footnote', // inferred name
    'base-carousel',
    '.code-block-decoration',
    'mat-icon',
    'sup.ec-cue',
    'elicitations',
    'follow-up',
  ].join(', '),
  // observed: an inline highlighted term wrapped in a button; its word must stay in the sentence.
  keepButton: 'button.ec-anchor',
};

const gemini: SiteAdapter = {
  id: 'gemini',
  host: 'gemini.google.com',
  name: 'Gemini',
  verified: true,
  replies(doc) {
    const bodies: HTMLElement[] = [];
    for (const response of all(doc, GEMINI.response)) {
      const body = first(response, GEMINI.body);
      if (body) bodies.push(body);
    }
    return outsideComposer(outermost(bodies), first(doc, GEMINI.composer));
  },
  isStreaming(reply, doc, isLast) {
    const response = reply.closest(GEMINI.response) ?? reply;
    // observed: done means no stop button AND the reply's own action row has a Copy button. Require both.
    // A code block's own copy button sits inside the body and exists mid-stream, so it does not count.
    const hasCopy = [...response.querySelectorAll(GEMINI.copy)].some((b) => !reply.contains(b));
    if (!hasCopy) return true;
    return isLast && first(doc, GEMINI.stop) !== null;
  },
  userTurns(doc) {
    return all(doc, GEMINI.user);
  },
  composer(doc) {
    return first(doc, GEMINI.composer);
  },
  sendButton(doc) {
    return first(doc, GEMINI.send);
  },
  extractOptions: {
    skip(node) {
      const el = asElement(node);
      if (!el) return undefined;
      if (el.matches(GEMINI.keepButton)) return false;
      if (el.matches(GEMINI.drop)) return true;
      return undefined;
    },
  },
  pillAnchor(reply) {
    return reply;
  },
  busy(doc) {
    return first(doc, GEMINI.stop) !== null;
  },
};

/* ---------- Claude (claude.ai): UNVERIFIED ---------- */

const CLAUDE = {
  // UNVERIFIED: the reply body class (newer and older builds).
  reply: '.font-claude-response, .font-claude-message',
  // UNVERIFIED: the message wrapper carries data-is-streaming="true" while writing.
  streaming: '[data-is-streaming]',
  // UNVERIFIED: stop control while writing.
  stop: 'button[aria-label*="Stop" i]',
  // UNVERIFIED: user messages.
  user: '[data-testid="user-message"]',
  // UNVERIFIED: a ProseMirror contenteditable composer.
  composer: 'div.ProseMirror[contenteditable="true"], [contenteditable="true"][aria-label*="prompt" i]',
  // UNVERIFIED: send button.
  send: 'button[aria-label="Send message" i], button[aria-label="Send Message"]',
};

const claude: SiteAdapter = {
  id: 'claude',
  host: 'claude.ai',
  name: 'Claude',
  verified: false,
  replies(doc) {
    return outsideComposer(outermost(all(doc, CLAUDE.reply)), first(doc, CLAUDE.composer));
  },
  isStreaming(reply, doc, isLast) {
    const wrapper = reply.closest(CLAUDE.streaming);
    if (wrapper) return wrapper.getAttribute('data-is-streaming') === 'true';
    return isLast && first(doc, CLAUDE.stop) !== null;
  },
  userTurns(doc) {
    return all(doc, CLAUDE.user);
  },
  composer(doc) {
    return first(doc, CLAUDE.composer);
  },
  sendButton(doc) {
    return first(doc, CLAUDE.send);
  },
  extractOptions: {
    skip(node) {
      const el = asElement(node);
      if (!el) return undefined;
      if (el.classList.contains('sr-only')) return true;
      return undefined;
    },
  },
  pillAnchor(reply) {
    return reply;
  },
  busy(doc) {
    return first(doc, CLAUDE.stop) !== null;
  },
};

export const ADAPTERS: Record<SiteId, SiteAdapter> = { chatgpt, gemini, claude };

const BY_HOST: Record<string, SiteId> = {
  'chatgpt.com': 'chatgpt',
  'gemini.google.com': 'gemini',
  'claude.ai': 'claude',
};

/** The site for a hostname, or null. */
export function siteForHost(hostname: string): SiteAdapter | null {
  const id = BY_HOST[hostname.toLowerCase()];
  return id ? ADAPTERS[id] : null;
}

/**
 * Pick the adapter. On the three real sites the hostname decides and nothing
 * on the page can change it. Anywhere else (only the local test harness ever
 * loads the script there) a `data-deslop-host` attribute on <html> names one.
 */
export function selectSite(hostname: string, override: string | null | undefined): SiteAdapter | null {
  const real = siteForHost(hostname);
  if (real) return real;
  if (!override) return null;
  return siteForHost(override);
}

/* ---------- Self-check ---------- */

export type LayoutStatus =
  /** Everything Deslop needs was found (or there is nothing to find yet). */
  | 'ok'
  /** Replies can be read, but the composer cannot: the button copies instead of sending. */
  | 'no-composer'
  /** The page looks like a chat, yet no replies can be found: the layout probably changed. */
  | 'unreadable';

export interface LayoutProbe {
  replies: number;
  userTurns: number;
  composer: boolean;
  /** A stop control is showing (a reply may be about to appear). */
  busy: boolean;
  /** How long the counts above have stayed the same, in ms. */
  settledMs: number;
}

/** How long a page must look wrong before saying so, so a slow first reply is not mistaken for breakage. */
export const LAYOUT_GRACE_MS = 8000;

/**
 * Judge whether the adapter can read the page. Pure, so it is tested directly.
 *
 * - No composer but replies found: the pill works; the button falls back to copying.
 * - People messages but no replies, nothing being written, for a while: unreadable.
 * - No composer and no replies at all, for a while: unreadable (every chat page has a composer).
 */
export function layoutStatus(p: LayoutProbe): LayoutStatus {
  if (p.replies > 0) return p.composer ? 'ok' : 'no-composer';
  if (p.settledMs < LAYOUT_GRACE_MS || p.busy) return 'ok';
  if (p.userTurns > 0) return 'unreadable';
  if (!p.composer) return 'unreadable';
  return 'ok';
}
