/**
 * Which reply is the "before" and which is the "after" of a Deslop click.
 *
 * A click on reply N records a pending send. The first reply that finishes
 * after it, at an index the chat did not have yet, is the rewrite, provided
 * the person message right before it is Deslop's request. If the person sent
 * their own message instead, the pending send is dropped and that reply is an
 * ordinary one. While a send is pending, more clicks are refused, so two
 * clicks never produce two requests.
 *
 * Pure and clock-free (time is passed in), so it is tested directly.
 */

import type { Finding } from '../../src/core/types.js';

export interface Side {
  text: string;
  score: number;
  band: string;
  findings: Finding[];
}

export interface PendingSend {
  /** Index of the reply that was clicked. */
  beforeIndex: number;
  before: Side;
  /** How many replies the chat had when the request went out; the rewrite will be at this index or later. */
  replyCount: number;
  prompt: string;
  sentAt: number;
}

/** A send that has not produced a reply in this long is forgotten. */
export const PENDING_TIMEOUT_MS = 10 * 60 * 1000;

/** The first line of the follow-up prompt, used to recognise it in the chat. */
export function promptSignature(prompt: string): string {
  return normalize(prompt.split('\n', 1)[0] ?? '');
}

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** True when a person message shown in the chat is the request Deslop sent. */
export function isDeslopRequest(userText: string, prompt: string): boolean {
  const signature = promptSignature(prompt);
  return signature.length > 0 && normalize(userText).includes(signature);
}

export type SendDecision = 'send' | 'busy';
export type FinishDecision = { kind: 'after'; before: Side } | { kind: 'ordinary' };

export class Pairing {
  pending: PendingSend | null = null;
  /** Rewrite reply index -> the before side it is compared with. */
  private pairs = new Map<number, Side>();

  /** True while a request is out and its reply has not arrived. */
  isBusy(now: number): boolean {
    if (this.pending && now - this.pending.sentAt > PENDING_TIMEOUT_MS) this.pending = null;
    return this.pending !== null;
  }

  /** Record a click. Refused while another request is waiting for its reply. */
  requestSend(input: Omit<PendingSend, 'sentAt'>, now: number): SendDecision {
    if (this.isBusy(now)) return 'busy';
    this.pending = { ...input, sentAt: now };
    return 'send';
  }

  /** The send did not happen (the person cancelled, or nothing could be sent or copied). */
  cancel(): void {
    this.pending = null;
  }

  /**
   * A reply finished. `precedingUserText` is the person message right before
   * it, or null when the page does not let us read it.
   */
  onReplyFinished(index: number, precedingUserText: string | null, now: number): FinishDecision {
    const known = this.pairs.get(index);
    if (known) return { kind: 'after', before: known };
    const p = this.pending;
    if (!p) return { kind: 'ordinary' };
    if (now - p.sentAt > PENDING_TIMEOUT_MS) {
      this.pending = null;
      return { kind: 'ordinary' };
    }
    // Replies that were already there when the request went out are never the rewrite.
    if (index < p.replyCount || index === p.beforeIndex) return { kind: 'ordinary' };
    if (precedingUserText !== null && !isDeslopRequest(precedingUserText, p.prompt)) {
      // The person wrote something else before the rewrite came: stop waiting.
      this.pending = null;
      return { kind: 'ordinary' };
    }
    this.pairs.set(index, p.before);
    this.pending = null;
    return { kind: 'after', before: p.before };
  }

  /** The before side of a rewrite reply, if it is one. */
  beforeOf(index: number): Side | undefined {
    return this.pairs.get(index);
  }

  /** Forget everything (the person switched chats). */
  reset(): void {
    this.pending = null;
    this.pairs.clear();
  }
}
