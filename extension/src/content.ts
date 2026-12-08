/// <reference types="chrome" />
/**
 * Deslop's content script. Watches the chat for finished assistant replies,
 * lints each one once, underlines what it found with the CSS Custom Highlight
 * API (no changes inside the reply's DOM), and puts a pill under it with the
 * score and the Deslop and Ask me buttons.
 *
 * Nothing here talks to the network. A Deslop click hands the reply's text to
 * the background worker, which asks the writer's own provider; the rewrite is then
 * shown in place of the reply, in a copy of its DOM. Ask me first asks the API
 * for a few questions about the vague passages, shows them in the pill, and
 * sends the answers back with the text for the rewrite. Nothing is posted in
 * the chat, and the original stays one click away.
 */

import { fnv1a64 } from '../../src/core/feedback.js';
import { lint } from '../../src/core/linter.js';
import type { Finding, LintResult } from '../../src/core/types.js';
import { copyCanvas, renderCard } from '../../src/browser/card.js';
import { CARD_WATERMARK } from '../../src/browser/config.js';
import { segmentText, spansOf } from '../../src/browser/segments.js';
import { layoutStatus, selectSite, type LayoutStatus, type SiteAdapter } from './adapters.js';
import { copyText } from './clipboard.js';
import { extract, mapIsLive, spanToBoundaries, type DomNode, type Extracted } from './extract.js';
import { thumbRecord, type Side } from './record.js';
import {
  applyToDom,
  ASK_MESSAGE,
  NEEDS_KEY,
  OPTIONS_MESSAGE,
  REWRITE_MESSAGE,
  type Answer,
  type AskReply,
  type AskRequest,
  type RewriteReply,
  type RewriteRequest,
} from './rewrite.js';
import { appendFeedback, onSiteSwitch, readLlm, readRewriteConfirmed, readSiteOn, writeRewriteConfirmed } from './settings.js';
import { Notice, Pill, Tooltip, themeOf, type Busy, type Theme, type TipItem } from './ui.js';

/** Wait this long after the last DOM change before looking. */
const DEBOUNCE_MS = 250;
/** A reply's text must stay the same this long before it is linted. */
const STABLE_MS = 600;
/** Lint at most this long per pass; the rest waits for the next frame. */
const LINT_BUDGET_MS = 40;

export const CONFIRM_QUESTION =
  "Deslop will send this reply's text to your AI provider, using your own API key, and show the rewrite here. Nothing is posted in the chat. Continue?";
export const UNREADABLE = "Deslop can't read this page layout yet.";
export const NO_QUESTIONS = 'Nothing here needs a question. Use Deslop for a plain rewrite.';
const RESTARTED = 'Deslop was updated or restarted. Reload the page and try again.';

interface Item {
  range: Range;
  findings: Finding[];
  /** For each finding, "k of n" when it covers n passages and this is the k-th. */
  positions: (string | undefined)[];
  severity: 'error' | 'warn';
}

interface ReplyState {
  el: HTMLElement;
  index: number;
  /** textContent when last seen, to notice changes cheaply. */
  signature: string;
  changedAt: number;
  /** The signature that was linted. */
  lintedSignature: string | null;
  extracted: Extracted | null;
  result: LintResult | null;
  items: Item[];
  theme: Theme;
  pill: Pill | null;
  /** The rewrite, once Deslop was clicked and the API answered. */
  rewrite: Rewrite | null;
  busy: Busy;
  thumb: 'up' | 'down' | null;
  recordId: string | undefined;
}

interface Rewrite {
  /** Wraps the rewritten copy of the reply; sits right after the reply. */
  host: HTMLElement;
  copy: HTMLElement;
  before: Side;
  after: Side;
  extracted: Extracted;
  items: Item[];
  showing: 'rewrite' | 'original';
  /** Which button made it: Deslop ("rewrite") or Ask me ("ask"). */
  method: 'rewrite' | 'ask';
}

const HIGHLIGHTS = ['deslop-warn', 'deslop-error', 'deslop-warn-dark', 'deslop-error-dark', 'deslop-active'] as const;

function highlightSupport(): boolean {
  return typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight === 'function';
}

function sideOf(s: ReplyState): Side | null {
  if (!s.extracted || !s.result) return null;
  return { text: s.extracted.text, score: s.result.score.value, band: s.result.score.band, findings: s.result.findings };
}

class Controller {
  private states = new Map<HTMLElement, ReplyState>();
  private cache = new Map<string, LintResult>();
  private tooltip = new Tooltip();
  private notice = new Notice();
  private on = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private path = location.pathname;
  private lastProbe = '';
  private probeSince = Date.now();
  private status: LayoutStatus = 'ok';
  private highlights = new Map<string, Highlight>();
  private hovered: Item | null = null;
  private pointer: { x: number; y: number } | null = null;
  private frame = 0;
  /** Rules whose general explanation has been shown, and the passage it was shown on. */
  private explained = new Set<string>();
  private explainedOn = new Map<string, Item>();

  constructor(private readonly adapter: SiteAdapter) {}

  async start(): Promise<void> {
    const observer = new MutationObserver((records) => {
      if (!this.on) return;
      // Ignore changes we made ourselves (our pill, tooltip and notice).
      if (records.every((r) => this.isOurs(r.target))) return;
      this.schedule(DEBOUNCE_MS);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    document.addEventListener('pointermove', (e) => this.onPointer(e), { passive: true });
    document.addEventListener('scroll', () => this.hideTip(), { passive: true, capture: true });
    document.addEventListener('pointerdown', () => this.hideTip(), { passive: true, capture: true });
    document.documentElement.addEventListener('pointerleave', () => this.hideTip(), { passive: true });
    onSiteSwitch(this.adapter.host, (on) => this.setOn(on));
    this.setOn(await readSiteOn(this.adapter.host));
  }

  private isOurs(node: Node): boolean {
    for (let n: Node | null = node; n; n = n.parentNode) {
      if (n instanceof HTMLElement && n.tagName.startsWith('DESLOP-')) return true;
      if (n instanceof ShadowRoot) return true;
    }
    return false;
  }

  setOn(on: boolean): void {
    this.on = on;
    if (on) {
      this.schedule(0);
    } else {
      clearTimeout(this.timer);
      this.teardown();
    }
  }

  private teardown(): void {
    for (const s of this.states.values()) {
      s.pill?.host.remove();
      this.dropRewrite(s);
    }
    this.states.clear();
    this.clearHighlights();
    this.tooltip.remove();
    this.notice.hide();
    this.hovered = null;
  }

  private schedule(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.scan(), ms);
  }

  /* ---------- Scanning ---------- */

  private scan(): void {
    if (!this.on) return;
    const now = Date.now();
    if (location.pathname !== this.path) {
      // A different chat: indexes start over.
      this.path = location.pathname;
      this.teardown();
    }
    const doc = document;
    // Our rewritten copies carry the reply's own classes; they are never replies themselves.
    const replies = this.adapter.replies(doc).filter((el) => !el.closest('deslop-rewrite'));
    const composer = this.adapter.composer(doc);
    const turns = this.adapter.userTurns(doc);
    this.updateStatus(replies.length, turns.length, composer !== null, now);

    let rescanIn = 0;
    let highlightsDirty = false;
    const started = performance.now();
    const live = new Set(replies);

    for (const [el, s] of this.states) {
      if (!live.has(el) || !el.isConnected) {
        s.pill?.host.remove();
        s.rewrite?.host.remove();
        if (s.items.length > 0) highlightsDirty = true;
        this.states.delete(el);
      }
    }

    // Newest first: it is the one the person is looking at.
    for (let i = replies.length - 1; i >= 0; i--) {
      const el = replies[i]!;
      let s = this.states.get(el);
      if (!s) {
        s = {
          el, index: i, signature: '', changedAt: now, lintedSignature: null, extracted: null, result: null,
          items: [], theme: 'light', pill: null, rewrite: null, busy: null, thumb: null, recordId: undefined,
        };
        this.states.set(el, s);
      }
      s.index = i;

      if (this.adapter.isStreaming(el, doc, i === replies.length - 1)) {
        // Do nothing while it is being written, and take down anything stale.
        if (s.items.length > 0) {
          s.items = [];
          highlightsDirty = true;
        }
        s.pill?.host.remove();
        s.lintedSignature = null;
        s.signature = '';
        continue;
      }

      const signature = el.textContent ?? '';
      if (signature !== s.signature) {
        s.signature = signature;
        s.changedAt = now;
      }
      if (now - s.changedAt < STABLE_MS) {
        rescanIn = Math.max(rescanIn, STABLE_MS - (now - s.changedAt) + 20);
        continue;
      }

      if (s.lintedSignature === signature && s.extracted) {
        // Same text. If the page re-rendered the nodes, rebuild the ranges.
        if (!mapIsLive(s.extracted, (n) => (n as unknown as Node).isConnected && el.contains(n as unknown as Node))) {
          this.lintReply(s);
          highlightsDirty = true;
        }
        this.attachPill(s);
        continue;
      }

      if (performance.now() - started > LINT_BUDGET_MS) {
        rescanIn = rescanIn || 16;
        continue;
      }
      this.lintReply(s);
      highlightsDirty = true;
    }

    if (highlightsDirty) this.paintHighlights();
    if (rescanIn > 0) this.schedule(rescanIn);
  }

  private updateStatus(replies: number, userTurns: number, composer: boolean, now: number): void {
    const probe = `${replies}|${userTurns}|${composer}`;
    if (probe !== this.lastProbe) {
      this.lastProbe = probe;
      this.probeSince = now;
    }
    const busy = this.adapter.busy(document);
    const settledMs = now - this.probeSince;
    const before = this.status;
    this.status = layoutStatus({ replies, userTurns, composer, busy, settledMs });
    if (this.status === 'unreadable') this.notice.show(UNREADABLE, themeOf(document.body));
    else this.notice.hide();
    // Not settled yet: look again once the grace period is over.
    if (replies === 0 && settledMs < 8000) this.schedule(8000 - settledMs + 50);
    if (before !== this.status) for (const s of this.states.values()) this.renderPill(s);
  }

  private lintText(text: string): LintResult {
    const key = fnv1a64(text);
    let result = this.cache.get(key);
    if (!result) {
      result = lint(text, { maskBlockquotes: false });
      this.cache.set(key, result);
      if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value as string);
    }
    return result;
  }

  private lintReply(s: ReplyState): void {
    const extracted = extract(s.el as unknown as DomNode, this.adapter.extractOptions);
    const result = this.lintText(extracted.text);
    if (s.rewrite && s.extracted && s.extracted.text !== extracted.text) {
      // The reply itself changed (regenerated or edited): the rewrite is stale.
      this.dropRewrite(s);
    }
    s.extracted = extracted;
    s.result = result;
    s.lintedSignature = s.signature;
    s.theme = themeOf(s.el);
    s.items = this.itemsFor(extracted, result.findings);
    this.renderPill(s);
  }

  private itemsFor(extracted: Extracted, findings: Finding[]): Item[] {
    const items: Item[] = [];
    let offset = 0;
    for (const seg of segmentText(extracted.text, findings)) {
      const start = offset;
      offset += seg.text.length;
      if (seg.findings.length === 0 || seg.text.trim() === '') continue;
      const b = spanToBoundaries(extracted, start, offset);
      if (!b) continue;
      const positions = seg.findings.map((f) => {
        const spans = spansOf(f);
        if (spans.length < 2) return undefined;
        const k = spans.findIndex((sp) => sp.start <= start && start < sp.end);
        return k >= 0 ? `${k + 1} of ${spans.length}` : undefined;
      });
      try {
        const range = document.createRange();
        range.setStart(b.start.node as unknown as Node, b.start.offset);
        range.setEnd(b.end.node as unknown as Node, b.end.offset);
        items.push({ range, findings: seg.findings, positions, severity: seg.findings.some((f) => f.severity === 'error') ? 'error' : 'warn' });
      } catch {
        // A node went away between extracting and now; the next pass rebuilds it.
      }
    }
    return items;
  }

  /* ---------- Highlights and the tooltip ---------- */

  private highlight(name: string): Highlight | null {
    if (!highlightSupport()) return null;
    let h = this.highlights.get(name);
    if (!h) {
      h = new Highlight();
      this.highlights.set(name, h);
      CSS.highlights.set(name, h);
    }
    return h;
  }

  private paintHighlights(): void {
    if (!highlightSupport()) return;
    for (const name of HIGHLIGHTS) this.highlight(name)?.clear();
    for (const s of this.states.values()) {
      for (const item of this.visibleItems(s)) {
        const name = `deslop-${item.severity}${s.theme === 'dark' ? '-dark' : ''}`;
        this.highlight(name)?.add(item.range);
      }
    }
    if (this.hovered) this.highlight('deslop-active')?.add(this.hovered.range);
  }

  /** The underlined passages on screen: the rewrite's while it shows, else the reply's. */
  private visibleItems(s: ReplyState): Item[] {
    return s.rewrite?.showing === 'rewrite' ? s.rewrite.items : s.items;
  }

  private clearHighlights(): void {
    if (!highlightSupport()) return;
    for (const name of HIGHLIGHTS) {
      this.highlights.get(name)?.clear();
      CSS.highlights.delete(name);
    }
    this.highlights.clear();
  }

  private onPointer(e: PointerEvent): void {
    if (!this.on) return;
    this.pointer = { x: e.clientX, y: e.clientY };
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.hitTest();
    });
  }

  private hideTip(): void {
    if (this.hovered) {
      this.hovered = null;
      this.highlight('deslop-active')?.clear();
    }
    this.tooltip.hide();
  }

  private hitTest(): void {
    const p = this.pointer;
    if (!p) return;
    for (const s of this.states.values()) {
      const items = this.visibleItems(s);
      if (items.length === 0) continue;
      const box = (s.rewrite?.showing === 'rewrite' ? s.rewrite.copy : s.el).getBoundingClientRect();
      if (p.x < box.left || p.x > box.right || p.y < box.top - 4 || p.y > box.bottom + 4) continue;
      for (const item of items) {
        for (const rect of item.range.getClientRects()) {
          if (p.x >= rect.left && p.x <= rect.right && p.y >= rect.top - 2 && p.y <= rect.bottom + 4) {
            this.showTip(item, rect, s.theme);
            return;
          }
        }
      }
    }
    this.hideTip();
  }

  private showTip(item: Item, rect: DOMRect, theme: Theme): void {
    const seen = new Set<string>();
    const tips: TipItem[] = [];
    item.findings.forEach((f, i) => {
      if (seen.has(f.ruleId)) return;
      seen.add(f.ruleId);
      // The general "why" once per rule; after that, only what is specific to this passage.
      const first = !this.explained.has(f.ruleId) || this.explainedOn.get(f.ruleId) === item;
      if (first) {
        this.explained.add(f.ruleId);
        this.explainedOn.set(f.ruleId, item);
      }
      const position = item.positions[i];
      tips.push({
        label: f.label,
        detail: f.message,
        severity: f.severity,
        ...(position ? { position } : {}),
        ...(first ? { explanation: f.explanation } : {}),
      });
    });
    this.tooltip.show(tips, rect, theme);
    if (this.hovered !== item) {
      this.hovered = item;
      const active = this.highlight('deslop-active');
      active?.clear();
      active?.add(item.range);
    }
  }

  /* ---------- The pill ---------- */

  private renderPill(s: ReplyState): void {
    const result = s.result;
    if (!result) return;
    const score = result.score;
    const rewrite = s.rewrite;
    if (!rewrite && score.lowConfidence) {
      s.pill?.host.remove();
      return;
    }
    if (!s.pill) {
      const state = s;
      s.pill = new Pill({
        deslop: () => void this.onDeslop(state),
        ask: () => void this.onAsk(state),
        thumb: (value) => void this.onThumb(state, value),
        copyImage: () => void this.onCopyImage(state),
        toggle: () => this.onToggle(state),
        copyText: () => void this.onCopyText(state),
      });
    }
    s.pill.setTheme(s.theme);
    s.pill.setBusy(s.busy);
    if (rewrite) {
      s.pill.render({
        kind: 'after',
        score: rewrite.after.score,
        band: rewrite.after.band,
        beforeScore: rewrite.before.score,
        canDeslop: false,
        thumb: s.thumb,
        showing: rewrite.showing,
      });
    } else {
      s.pill.render({
        kind: score.band === 'clean' ? 'quiet' : 'score',
        score: score.value,
        band: score.band,
        canDeslop: result.findings.length > 0 && score.band !== 'clean',
        thumb: null,
      });
    }
    this.attachPill(s);
  }

  private attachPill(s: ReplyState): void {
    const pill = s.pill;
    if (!pill || !s.result) return;
    if (!s.rewrite && s.result.score.lowConfidence) return;
    const anchor = s.rewrite?.host ?? this.adapter.pillAnchor(s.el);
    if (s.rewrite && s.rewrite.host.previousElementSibling !== s.el) s.el.after(s.rewrite.host);
    if (anchor.nextElementSibling !== pill.host) anchor.after(pill.host);
  }

  /** The one-time note that the reply goes to the writer's provider. False when there is no key yet, or the person cancels. */
  private async confirmOnce(pill: Pill): Promise<boolean> {
    if (!(await readLlm())) {
      pill.message(NEEDS_KEY);
      try {
        await chrome.runtime.sendMessage({ type: OPTIONS_MESSAGE });
      } catch {
        // The worker is gone; the message above still says what to do.
      }
      return false;
    }
    if (await readRewriteConfirmed()) return true;
    const ok = await pill.confirm(CONFIRM_QUESTION);
    if (ok) await writeRewriteConfirmed();
    return ok;
  }

  /** Hand a request to the background worker. */
  private async send<R extends RewriteReply | AskReply>(request: RewriteRequest | AskRequest): Promise<R> {
    try {
      return ((await chrome.runtime.sendMessage(request)) as R | undefined) ?? ({ ok: false, message: "Couldn't get a rewrite." } as R);
    } catch {
      return { ok: false, message: RESTARTED } as R;
    }
  }

  /** The reply changed or went away while we waited, so what we have no longer fits it. */
  private stale(s: ReplyState, before: Side): boolean {
    return !s.el.isConnected || !s.extracted || s.extracted.text !== before.text;
  }

  private async onDeslop(s: ReplyState): Promise<void> {
    const pill = s.pill;
    const before = sideOf(s);
    if (!pill || !before || s.busy || s.rewrite) return;
    if (!(await this.confirmOnce(pill))) return;
    await this.rewriteWith(s, before, 'rewrite');
  }

  private async onAsk(s: ReplyState): Promise<void> {
    const pill = s.pill;
    const before = sideOf(s);
    if (!pill || !before || s.busy || s.rewrite) return;
    if (!(await this.confirmOnce(pill))) return;
    s.busy = 'ask';
    pill.message('');
    this.renderPill(s);
    const reply = await this.send<AskReply>({ type: ASK_MESSAGE, text: before.text });
    s.busy = null;
    this.renderPill(s);
    if (this.stale(s, before)) return;
    if (!reply.ok) {
      pill.message(reply.message || "Couldn't get any questions.");
      return;
    }
    if (reply.result.questions.length === 0) {
      pill.message(NO_QUESTIONS);
      return;
    }
    const filled = await pill.askQuestions(reply.result.questions);
    // Skipped questions are left out; with nothing answered there is nothing to send.
    const answers: Answer[] = (filled ?? []).filter((a) => a.answer !== '');
    if (answers.length === 0 || this.stale(s, before) || s.busy || s.rewrite) return;
    await this.rewriteWith(s, before, 'ask', answers);
  }

  /** Ask for the rewrite, with the writer's answers for Ask me, and show it. */
  private async rewriteWith(s: ReplyState, before: Side, method: 'rewrite' | 'ask', answers?: Answer[]): Promise<void> {
    const pill = s.pill;
    if (!pill) return;
    s.busy = method === 'ask' ? 'answers' : 'deslop';
    pill.message('');
    this.renderPill(s);
    const request: RewriteRequest = { type: REWRITE_MESSAGE, text: before.text, ...(answers ? { answers } : {}) };
    const reply = await this.send<RewriteReply>(request);
    s.busy = null;
    // The reply may have changed or gone while we waited.
    if (this.stale(s, before)) {
      this.renderPill(s);
      return;
    }
    if (!reply.ok) {
      this.renderPill(s);
      pill.message(reply.message || "Couldn't get a rewrite.");
      return;
    }
    if (reply.result.replacements.length === 0) {
      this.renderPill(s);
      pill.message('No rewrite passed the checks, so the reply is unchanged.');
      return;
    }
    this.showRewrite(s, before, reply.result.replacements, method);
  }

  /** Build the rewritten copy of the reply and swap it in. */
  private showRewrite(
    s: ReplyState,
    before: Side,
    replacements: { start: number; end: number; text: string }[],
    method: 'rewrite' | 'ask',
  ): void {
    const copy = s.el.cloneNode(true) as HTMLElement;
    const applied = applyToDom(copy, replacements, this.adapter.extractOptions);
    if (applied === 0) {
      this.renderPill(s);
      s.pill?.message("Couldn't fit the rewrite into this reply.");
      return;
    }
    const host = document.createElement('deslop-rewrite');
    // `contents`, so the copy lays out as if it were the reply itself.
    host.style.display = 'contents';
    host.append(copy);
    const extracted = extract(copy as unknown as DomNode, this.adapter.extractOptions);
    const result = this.lintText(extracted.text);
    const after: Side = { text: extracted.text, score: result.score.value, band: result.score.band, findings: result.findings };
    s.rewrite = { host, copy, before, after, extracted, items: [], showing: 'rewrite', method };
    s.thumb = null;
    s.recordId = undefined;
    s.el.after(host);
    s.el.style.display = 'none';
    s.rewrite.items = this.itemsFor(extracted, result.findings);
    this.renderPill(s);
    this.paintHighlights();
    const kept = replacements.length - applied;
    s.pill?.message(kept > 0 ? `Rewritten here only; ${kept} ${kept === 1 ? 'edit' : 'edits'} could not be placed.` : 'Rewritten here only. The chat is unchanged.');
  }

  private dropRewrite(s: ReplyState): void {
    if (!s.rewrite) return;
    s.rewrite.host.remove();
    s.rewrite = null;
    s.el.style.display = '';
    s.thumb = null;
    s.recordId = undefined;
  }

  private onToggle(s: ReplyState): void {
    const r = s.rewrite;
    if (!r) return;
    r.showing = r.showing === 'rewrite' ? 'original' : 'rewrite';
    s.el.style.display = r.showing === 'rewrite' ? 'none' : '';
    r.copy.style.display = r.showing === 'rewrite' ? '' : 'none';
    this.hideTip();
    this.renderPill(s);
    this.paintHighlights();
  }

  private async onCopyText(s: ReplyState): Promise<void> {
    const r = s.rewrite;
    if (!r || !s.pill) return;
    const ok = await copyText(r.copy.innerText || r.copy.textContent || '');
    s.pill.message(ok ? 'Rewrite copied.' : "Couldn't copy. Your browser blocked the clipboard.");
  }

  private async onThumb(s: ReplyState, thumb: 'up' | 'down'): Promise<void> {
    const r = s.rewrite;
    if (!r || !s.pill) return;
    const record = thumbRecord({ before: r.before, after: r.after, thumb, method: r.method });
    try {
      await appendFeedback(record, s.recordId);
      s.recordId = record.id;
      s.thumb = thumb;
      this.renderPill(s);
      s.pill.message('Thanks. Saved on this computer only.');
    } catch {
      s.pill.message("Couldn't save that.");
    }
  }

  private async onCopyImage(s: ReplyState): Promise<void> {
    const r = s.rewrite;
    if (!r || !s.pill) return;
    try {
      const canvas = renderCard({ before: r.before, after: r.after, watermark: CARD_WATERMARK });
      const how = await copyCanvas(canvas);
      s.pill.message(how === 'copied' ? 'Image copied.' : 'Image saved to your downloads.');
    } catch {
      s.pill.message("Couldn't make the image.");
    }
  }
}

function boot(): void {
  const w = window as unknown as { __deslopStarted?: boolean };
  if (w.__deslopStarted) return;
  const adapter = selectSite(location.hostname, document.documentElement.getAttribute('data-deslop-host'));
  if (!adapter) return;
  w.__deslopStarted = true;
  void new Controller(adapter).start();
}

boot();
