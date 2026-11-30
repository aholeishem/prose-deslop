import { describe, expect, it } from 'vitest';
import { buildFollowUpPrompt } from '../../src/core/deslop-prompt.js';
import { lint } from '../../src/core/linter.js';
import { isDeslopRequest, Pairing, PENDING_TIMEOUT_MS, promptSignature, type Side } from '../../extension/src/pairing.js';

const SLOPPY = "Great question! Let's delve into the ever-evolving landscape of remote work. I hope this helps!";

function side(text: string): Side {
  const r = lint(text);
  return { text, score: r.score.value, band: r.score.band, findings: r.findings };
}

const before = side(SLOPPY);
const prompt = buildFollowUpPrompt(before.findings);
/** How the chat shows the sent prompt: Gemini prefixes a hidden "You said ", whitespace may differ. */
const shown = `You said ${prompt.replace(/\n/g, '\n\n')}`;

describe('recognising the request in the chat', () => {
  it('matches the prompt as the chat shows it, and nothing else', () => {
    expect(promptSignature(prompt)).toBe('rewrite your previous reply so it sounds like a person wrote it.');
    expect(isDeslopRequest(shown, prompt)).toBe(true);
    expect(isDeslopRequest('Can you make it shorter?', prompt)).toBe(false);
    expect(isDeslopRequest('anything', '')).toBe(false);
  });
});

describe('pairing a rewrite with its original', () => {
  it('the first new reply after the request is the rewrite of the clicked one', () => {
    const p = new Pairing();
    // Two replies on the page; the person clicks the second (index 1).
    expect(p.requestSend({ beforeIndex: 1, before, replyCount: 2, prompt }, 0)).toBe('send');
    expect(p.isBusy(10)).toBe(true);
    const d = p.onReplyFinished(2, shown, 1000);
    expect(d).toEqual({ kind: 'after', before });
    expect(p.isBusy(1000)).toBe(false);
    expect(p.beforeOf(2)).toBe(before);
  });

  it('older replies finishing again (a re-render) are never taken for the rewrite', () => {
    const p = new Pairing();
    p.requestSend({ beforeIndex: 1, before, replyCount: 2, prompt }, 0);
    expect(p.onReplyFinished(0, null, 10).kind).toBe('ordinary');
    expect(p.onReplyFinished(1, null, 10).kind).toBe('ordinary');
    expect(p.isBusy(10)).toBe(true);
  });

  it('keeps the pair when the rewrite reply is linted again later', () => {
    const p = new Pairing();
    p.requestSend({ beforeIndex: 0, before, replyCount: 1, prompt }, 0);
    p.onReplyFinished(1, shown, 5);
    expect(p.onReplyFinished(1, shown, 99)).toEqual({ kind: 'after', before });
  });

  it('if the person sends their own message instead, that reply is ordinary and the wait ends', () => {
    const p = new Pairing();
    p.requestSend({ beforeIndex: 0, before, replyCount: 1, prompt }, 0);
    expect(p.onReplyFinished(1, 'Actually, make it about hybrid work.', 50).kind).toBe('ordinary');
    expect(p.isBusy(50)).toBe(false);
    // A later reply is not mistaken for the rewrite either.
    expect(p.onReplyFinished(2, 'Thanks', 60).kind).toBe('ordinary');
  });

  it('when the request went out after a message of their own, only the reply to the request pairs', () => {
    const p = new Pairing();
    p.requestSend({ beforeIndex: 0, before, replyCount: 1, prompt }, 0);
    // Reply 1 answers the request; their own message gets reply 2.
    expect(p.onReplyFinished(1, shown, 10).kind).toBe('after');
    expect(p.onReplyFinished(2, 'And a title?', 20).kind).toBe('ordinary');
  });

  it('pairs anyway when the page does not let us read the person message', () => {
    const p = new Pairing();
    p.requestSend({ beforeIndex: 0, before, replyCount: 1, prompt }, 0);
    expect(p.onReplyFinished(1, null, 10).kind).toBe('after');
  });

  it('a second click while the first request is waiting is refused, on any reply', () => {
    const p = new Pairing();
    expect(p.requestSend({ beforeIndex: 0, before, replyCount: 1, prompt }, 0)).toBe('send');
    expect(p.requestSend({ beforeIndex: 0, before, replyCount: 1, prompt }, 5)).toBe('busy');
    const other = side('In conclusion, it is a game-changer. I hope this helps!');
    expect(p.requestSend({ beforeIndex: 3, before: other, replyCount: 4, prompt }, 6)).toBe('busy');
    // The first request still decides the pair.
    expect(p.onReplyFinished(1, shown, 10)).toEqual({ kind: 'after', before });
  });

  it('after the rewrite arrives, a new click on the rewrite starts a new pair', () => {
    const p = new Pairing();
    p.requestSend({ beforeIndex: 0, before, replyCount: 1, prompt }, 0);
    p.onReplyFinished(1, shown, 10);
    const rewrite = side('Remote work is the default now for most teams I talk to.');
    expect(p.requestSend({ beforeIndex: 1, before: rewrite, replyCount: 2, prompt }, 20)).toBe('send');
    expect(p.onReplyFinished(2, shown, 30)).toEqual({ kind: 'after', before: rewrite });
    expect(p.beforeOf(1)).toBe(before);
  });

  it('a request with no reply for too long is forgotten', () => {
    const p = new Pairing();
    p.requestSend({ beforeIndex: 0, before, replyCount: 1, prompt }, 0);
    expect(p.isBusy(PENDING_TIMEOUT_MS + 1)).toBe(false);
    p.requestSend({ beforeIndex: 0, before, replyCount: 1, prompt }, 0);
    expect(p.onReplyFinished(1, shown, PENDING_TIMEOUT_MS + 1).kind).toBe('ordinary');
  });

  it('cancel and reset clear the wait and the pairs', () => {
    const p = new Pairing();
    p.requestSend({ beforeIndex: 0, before, replyCount: 1, prompt }, 0);
    p.cancel();
    expect(p.isBusy(1)).toBe(false);
    p.requestSend({ beforeIndex: 0, before, replyCount: 1, prompt }, 0);
    p.onReplyFinished(1, shown, 1);
    p.reset();
    expect(p.beforeOf(1)).toBeUndefined();
  });
});
