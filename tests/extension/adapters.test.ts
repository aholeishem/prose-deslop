import { describe, expect, it } from 'vitest';
import {
  ADAPTERS,
  LAYOUT_GRACE_MS,
  layoutStatus,
  selectSite,
  siteForHost,
  textOfTurnBefore,
  type LayoutProbe,
} from '../../extension/src/adapters.js';

describe('site selection', () => {
  it('picks the adapter from the real hostname', () => {
    expect(selectSite('chatgpt.com', null)?.id).toBe('chatgpt');
    expect(selectSite('gemini.google.com', null)?.id).toBe('gemini');
    expect(selectSite('claude.ai', null)?.id).toBe('claude');
    expect(selectSite('CHATGPT.COM', null)?.id).toBe('chatgpt');
  });

  it('ignores the harness override on a real site, so a page cannot switch adapters', () => {
    expect(selectSite('chatgpt.com', 'claude.ai')?.id).toBe('chatgpt');
    expect(selectSite('claude.ai', 'gemini.google.com')?.id).toBe('claude');
  });

  it('honours the override elsewhere (the local harness), and only for the three sites', () => {
    expect(selectSite('127.0.0.1', 'gemini.google.com')?.id).toBe('gemini');
    expect(selectSite('localhost', 'claude.ai')?.id).toBe('claude');
    expect(selectSite('localhost', 'example.com')).toBeNull();
    expect(selectSite('localhost', null)).toBeNull();
    expect(selectSite('example.com', '')).toBeNull();
  });

  it('lookups by host match the switch keys the popup uses', () => {
    for (const adapter of Object.values(ADAPTERS)) expect(siteForHost(adapter.host)).toBe(adapter);
    expect(siteForHost('www.chatgpt.com')).toBeNull();
  });

  it('marks claude.ai as unverified and the two sites with field notes as verified', () => {
    expect(ADAPTERS.claude.verified).toBe(false);
    expect(ADAPTERS.chatgpt.verified).toBe(true);
    expect(ADAPTERS.gemini.verified).toBe(true);
  });
});

describe('layout self-check', () => {
  const probe = (p: Partial<LayoutProbe>): LayoutProbe => ({
    replies: 0,
    userTurns: 0,
    composer: true,
    busy: false,
    settledMs: LAYOUT_GRACE_MS,
    ...p,
  });

  it('is fine when replies and the composer are found', () => {
    expect(layoutStatus(probe({ replies: 3, userTurns: 3 }))).toBe('ok');
  });

  it('falls back to copying when replies are found but the composer is not', () => {
    expect(layoutStatus(probe({ replies: 2, composer: false }))).toBe('no-composer');
    // Even straight away: the pill shows, and its button must copy.
    expect(layoutStatus(probe({ replies: 2, composer: false, settledMs: 0 }))).toBe('no-composer');
  });

  it('an empty new chat with a composer is fine', () => {
    expect(layoutStatus(probe({}))).toBe('ok');
  });

  it('says unreadable when people messages exist but no reply can be found', () => {
    expect(layoutStatus(probe({ userTurns: 2 }))).toBe('unreadable');
  });

  it('says unreadable when neither replies nor a composer can be found', () => {
    expect(layoutStatus(probe({ composer: false }))).toBe('unreadable');
  });

  it('waits out the grace period and any reply still being written before judging', () => {
    expect(layoutStatus(probe({ userTurns: 1, settledMs: LAYOUT_GRACE_MS - 1 }))).toBe('ok');
    expect(layoutStatus(probe({ userTurns: 1, busy: true, settledMs: 60_000 }))).toBe('ok');
    expect(layoutStatus(probe({ composer: false, settledMs: 100 }))).toBe('ok');
  });
});

describe('the person message before a reply', () => {
  /** Fake elements placed at positions in the page; compareDocumentPosition says who comes first. */
  const at = (pos: number, text: string) =>
    ({
      pos,
      textContent: text,
      compareDocumentPosition(other: { pos: number }) {
        return other.pos > pos ? 4 : 2;
      },
    }) as unknown as HTMLElement;

  it('is the last person message above the reply', () => {
    const turns = [at(1, 'first'), at(3, 'second'), at(5, 'third')];
    expect(textOfTurnBefore(at(4, ''), turns)).toBe('second');
    expect(textOfTurnBefore(at(9, ''), turns)).toBe('third');
  });

  it('is null when there is none', () => {
    expect(textOfTurnBefore(at(0, ''), [at(1, 'later')])).toBeNull();
    expect(textOfTurnBefore(at(5, ''), [])).toBeNull();
  });
});
