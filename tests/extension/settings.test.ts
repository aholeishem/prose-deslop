import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  appendFeedback,
  clearFeedback,
  isSiteOn,
  KEYS,
  onSiteSwitch,
  readFeedback,
  readRewriteConfirmed,
  readSiteOn,
  setSiteOn,
  siteChange,
  writeRewriteConfirmed,
  writeSiteOn,
} from '../../extension/src/settings.js';
import { thumbRecord } from '../../extension/src/record.js';

describe('the per-site on/off switch', () => {
  it('is on unless switched off', () => {
    expect(isSiteOn(undefined, 'chatgpt.com')).toBe(true);
    expect(isSiteOn({}, 'chatgpt.com')).toBe(true);
    expect(isSiteOn({ 'chatgpt.com': false }, 'chatgpt.com')).toBe(false);
    expect(isSiteOn({ 'chatgpt.com': false }, 'claude.ai')).toBe(true);
  });

  it('stores only the sites switched off, without touching the others', () => {
    const off = setSiteOn(undefined, 'chatgpt.com', false);
    expect(off).toEqual({ 'chatgpt.com': false });
    const both = setSiteOn(off, 'claude.ai', false);
    expect(both).toEqual({ 'chatgpt.com': false, 'claude.ai': false });
    expect(setSiteOn(both, 'chatgpt.com', true)).toEqual({ 'claude.ai': false });
    expect(off).toEqual({ 'chatgpt.com': false });
  });

  it('a storage change tells a page only about its own site, and only when it flips', () => {
    const change = (oldValue: unknown, newValue: unknown) => ({ [KEYS.sites]: { oldValue, newValue } });
    expect(siteChange(change(undefined, { 'chatgpt.com': false }), 'chatgpt.com')).toBe(false);
    expect(siteChange(change({ 'chatgpt.com': false }, {}), 'chatgpt.com')).toBe(true);
    expect(siteChange(change(undefined, { 'claude.ai': false }), 'chatgpt.com')).toBeUndefined();
    expect(siteChange({ [KEYS.feedback]: { newValue: [] } }, 'chatgpt.com')).toBeUndefined();
  });
});

/** A chrome.storage.local stand-in with onChanged, like the browser's. */
function fakeChrome() {
  const data: Record<string, unknown> = {};
  const listeners: ((changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void)[] = [];
  return {
    data,
    storage: {
      local: {
        async get(key: string) {
          return key in data ? { [key]: structuredClone(data[key]) } : {};
        },
        async set(items: Record<string, unknown>) {
          const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
          for (const [k, v] of Object.entries(items)) {
            changes[k] = { oldValue: data[k], newValue: v };
            data[k] = structuredClone(v);
          }
          for (const l of listeners) l(changes, 'local');
        },
      },
      onChanged: { addListener: (l: (typeof listeners)[number]) => listeners.push(l) },
    },
  };
}

describe('storage wrappers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('round-trips the switch and calls the page listener live', async () => {
    const chrome = fakeChrome();
    vi.stubGlobal('chrome', chrome);
    const seen: boolean[] = [];
    onSiteSwitch('gemini.google.com', (on) => seen.push(on));
    expect(await readSiteOn('gemini.google.com')).toBe(true);
    await writeSiteOn('gemini.google.com', false);
    await writeSiteOn('claude.ai', false);
    expect(await readSiteOn('gemini.google.com')).toBe(false);
    await writeSiteOn('gemini.google.com', true);
    expect(seen).toEqual([false, true]);
    expect(chrome.data[KEYS.sites]).toEqual({ 'claude.ai': false });
  });

  it('remembers the one-time confirmation', async () => {
    vi.stubGlobal('chrome', fakeChrome());
    expect(await readRewriteConfirmed()).toBe(false);
    await writeRewriteConfirmed();
    expect(await readRewriteConfirmed()).toBe(true);
  });

  it('appends feedback records under one key', async () => {
    const chrome = fakeChrome();
    vi.stubGlobal('chrome', chrome);
    const side = { text: 'a', score: 50, band: 'sloppy', findings: [] };
    const r1 = thumbRecord({ before: side, after: { ...side, text: 'b', score: 0 }, thumb: 'up', id: '1' });
    const r2 = thumbRecord({ before: side, after: { ...side, text: 'c', score: 0 }, thumb: 'down', id: '2' });
    await appendFeedback(r1);
    await appendFeedback(r2);
    expect((await readFeedback()).map((r) => r.id)).toEqual(['1', '2']);
    expect(Object.keys(chrome.data)).toEqual([KEYS.feedback]);
  });

  it('clears the stored feedback records and says how many there were', async () => {
    const chrome = fakeChrome();
    vi.stubGlobal('chrome', chrome);
    const side = { text: 'a', score: 50, band: 'sloppy', findings: [] };
    await appendFeedback(thumbRecord({ before: side, after: { ...side, text: 'b', score: 0 }, thumb: 'up', id: '1' }));
    await appendFeedback(thumbRecord({ before: side, after: { ...side, text: 'c', score: 0 }, thumb: 'down', id: '2' }));
    await writeSiteOn('claude.ai', false);
    expect(await clearFeedback()).toBe(2);
    expect(await readFeedback()).toEqual([]);
    // Only the ratings go; the site switches stay.
    expect(await readSiteOn('claude.ai')).toBe(false);
    expect(await clearFeedback()).toBe(0);
  });

  it('works without chrome.storage (a plain page): defaults, no throw', async () => {
    vi.stubGlobal('chrome', undefined);
    expect(await readSiteOn('chatgpt.com')).toBe(true);
    expect(await readFeedback()).toEqual([]);
    await expect(writeRewriteConfirmed()).resolves.toBeUndefined();
  });
});
