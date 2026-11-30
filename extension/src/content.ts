/// <reference types="chrome" />
/**
 * Deslop's content script. Watches the chat for finished assistant replies,
 * lints each one once, underlines what it found with the CSS Custom Highlight
 * API (no changes inside the reply's DOM), and puts a pill under it with the
 * score and the Deslop button.
 *
 * Nothing here talks to the network. The only thing it ever sends is the
 * follow-up message, typed into the chat's own composer, after a click.
 */

import { buildFollowUpPrompt } from '../../src/core/deslop-prompt.js';
import { fnv1a64 } from '../../src/core/feedback.js';
import { lint } from '../../src/core/linter.js';
import type { Finding, LintResult } from '../../src/core/types.js';
import { copyCanvas, renderCard } from '../../src/browser/card.js';
import { CARD_WATERMARK } from '../../src/browser/config.js';
import { segmentText } from '../../src/browser/segments.js';
import { layoutStatus, selectSite, textOfTurnBefore, type LayoutStatus, type SiteAdapter } from './adapters.js';
import { copyText, sendThroughComposer } from './composer.js';
import { extract, mapIsLive, spanToBoundaries, type DomNode, type Extracted } from './extract.js';
import { Pairing, type Side } from './pairing.js';
import { thumbRecord } from './record.js';
import { appendFeedback, onSiteSwitch, readSendConfirmed, readSiteOn, writeSendConfirmed } from './settings.js';
import { Notice, Pill, Tooltip, themeOf, type Theme, type TipItem } from './ui.js';

/** Wait this long after the last DOM change before looking. */
const DEBOUNCE_MS = 250;
/** A reply's text must stay the same this long before it is linted. */
const STABLE_MS = 600;
/** Lint at most this long per pass; the rest waits for the next frame. */
const LINT_BUDGET_MS = 40;

export const CONFIRM_QUESTION =
  'Deslop will send a follow-up message in this chat asking for a cleaner rewrite. Continue?';
export const UNREADABLE = "Deslop can't read this page layout yet.";
const COPY_NOTE = "Deslop can't read this page layout yet, so the button copies the request for you to paste.";

interface Item {
  range: Range;
  findings: Finding[];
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
  before: Side | null;
  thumb: 'up' | 'down' | null;
  recordId: string | undefined;
  /** The Deslop button fell back to copying for this reply. */
  copyMode: boolean;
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
  private pairing = new Pairing();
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
    for (const s of this.states.values()) s.pill?.host.remove();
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
      this.pairing.reset();
    }
    const doc = document;
    const replies = this.adapter.replies(doc);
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
          items: [], theme: 'light', pill: null, before: null, thumb: null, recordId: undefined, copyMode: false,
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
          this.lintReply(s, turns, now);
          highlightsDirty = true;
        }
        this.attachPill(s);
        continue;
      }

      if (performance.now() - started > LINT_BUDGET_MS) {
        rescanIn = rescanIn || 16;
        continue;
      }
      this.lintReply(s, turns, now);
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

  private lintReply(s: ReplyState, turns: HTMLElement[], now: number): void {
    const extracted = extract(s.el as unknown as DomNode, this.adapter.extractOptions);
    const key = fnv1a64(extracted.text);
    let result = this.cache.get(key);
    if (!result) {
      result = lint(extracted.text, { maskBlockquotes: false });
      this.cache.set(key, result);
      if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value as string);
    }
    s.extracted = extracted;
    s.result = result;
    s.lintedSignature = s.signature;
    s.theme = themeOf(s.el);
    s.items = this.itemsFor(extracted, result.findings);

    const decision = this.pairing.onReplyFinished(s.index, textOfTurnBefore(s.el, turns), now);
    if (decision.kind === 'after') {
      if (s.before !== decision.before) {
        s.thumb = null;
        s.recordId = undefined;
      }
      s.before = decision.before;
    } else {
      s.before = null;
    }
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
      try {
        const range = document.createRange();
        range.setStart(b.start.node as unknown as Node, b.start.offset);
        range.setEnd(b.end.node as unknown as Node, b.end.offset);
        items.push({ range, findings: seg.findings, severity: seg.findings.some((f) => f.severity === 'error') ? 'error' : 'warn' });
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
      for (const item of s.items) {
        const name = `deslop-${item.severity}${s.theme === 'dark' ? '-dark' : ''}`;
        this.highlight(name)?.add(item.range);
      }
    }
    if (this.hovered) this.highlight('deslop-active')?.add(this.hovered.range);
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
      if (s.items.length === 0) continue;
      const box = s.el.getBoundingClientRect();
      if (p.x < box.left || p.x > box.right || p.y < box.top - 4 || p.y > box.bottom + 4) continue;
      for (const item of s.items) {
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
    for (const f of item.findings) {
      if (seen.has(f.label)) continue;
      seen.add(f.label);
      tips.push({ label: f.label, explanation: f.explanation, severity: f.severity });
    }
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
    const isAfter = s.before !== null;
    if (!isAfter && score.lowConfidence) {
      s.pill?.host.remove();
      return;
    }
    if (!s.pill) {
      const state = s;
      s.pill = new Pill({
        deslop: () => void this.onDeslop(state),
        thumb: (value) => void this.onThumb(state, value),
        copyImage: () => void this.onCopyImage(state),
      });
    }
    s.pill.setTheme(s.theme);
    const noComposer = this.status === 'no-composer';
    const canDeslop = result.findings.length > 0 && score.band !== 'clean';
    s.pill.render({
      kind: isAfter ? 'after' : score.band === 'clean' ? 'quiet' : 'score',
      score: score.value,
      band: score.band,
      ...(isAfter ? { beforeScore: s.before!.score } : {}),
      canDeslop,
      thumb: s.thumb,
      ...(noComposer && canDeslop ? { note: COPY_NOTE } : {}),
    });
    this.attachPill(s);
  }

  private attachPill(s: ReplyState): void {
    const pill = s.pill;
    if (!pill || !s.result) return;
    if (!s.before && s.result.score.lowConfidence) return;
    const anchor = this.adapter.pillAnchor(s.el);
    if (anchor.nextElementSibling !== pill.host) anchor.after(pill.host);
  }

  private async onDeslop(s: ReplyState): Promise<void> {
    const pill = s.pill;
    const result = s.result;
    const side = sideOf(s);
    if (!pill || !result || !side) return;
    const prompt = buildFollowUpPrompt(result.findings);
    if (!prompt) return;
    const now = Date.now();

    const composerMissing = this.adapter.composer(document) === null;
    if (composerMissing || s.copyMode) {
      await this.copyInstead(s, prompt);
      return;
    }
    if (this.pairing.isBusy(now)) {
      pill.message('Waiting for the rewrite to finish.');
      return;
    }
    if (!(await readSendConfirmed())) {
      const ok = await pill.confirm(CONFIRM_QUESTION);
      if (!ok) return;
      await writeSendConfirmed();
    }
    const replyCount = this.adapter.replies(document).length;
    if (this.pairing.requestSend({ beforeIndex: s.index, before: side, replyCount, prompt }, Date.now()) === 'busy') {
      pill.message('Waiting for the rewrite to finish.');
      return;
    }
    pill.setBusy(true);
    pill.message('');
    const outcome = await sendThroughComposer(this.adapter, document, prompt);
    pill.setBusy(false);
    if (outcome === 'sent') {
      pill.message('Asked for a rewrite. It gets its own score when it is done.');
    } else if (outcome === 'filled') {
      pill.message('The request is in the chat box. Press Enter to send it.');
    } else {
      this.pairing.cancel();
      s.copyMode = true;
      await this.copyInstead(s, prompt);
    }
  }

  /** The fallback: copy the request and say what to do with it. */
  private async copyInstead(s: ReplyState, prompt: string): Promise<void> {
    const side = sideOf(s);
    const pill = s.pill;
    if (!side || !pill) return;
    const ok = await copyText(prompt);
    if (ok) {
      // If they paste and send it, the reply still gets paired.
      this.pairing.cancel();
      this.pairing.requestSend(
        { beforeIndex: s.index, before: side, replyCount: this.adapter.replies(document).length, prompt },
        Date.now(),
      );
    }
    pill.message(ok ? 'Copied. Paste it into the chat box and send it.' : "Couldn't copy. Your browser blocked the clipboard.");
  }

  private async onThumb(s: ReplyState, thumb: 'up' | 'down'): Promise<void> {
    const after = sideOf(s);
    if (!s.before || !after || !s.pill) return;
    const record = thumbRecord({ before: s.before, after, thumb });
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
    const after = sideOf(s);
    if (!s.before || !after || !s.pill) return;
    try {
      const canvas = renderCard({ before: s.before, after, watermark: CARD_WATERMARK });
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
