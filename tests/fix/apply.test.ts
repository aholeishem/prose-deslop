import { describe, expect, it } from 'vitest';
import { applyRewrites, diffWords, formatDiff } from '../../src/fix/apply.js';

describe('applyRewrites', () => {
  it('changes only the replaced spans, byte for byte', () => {
    const text = 'Keep\r\n  this — exactly.\tOld one. Middle 1,200 stays. Old two.\n\n';
    const a = text.indexOf('Old one.');
    const b = text.indexOf('Old two.');
    const out = applyRewrites(text, [
      { start: b, end: b + 8, text: 'New two!' },
      { start: a, end: a + 8, text: 'Newer one.' },
    ]);
    expect(out).toBe('Keep\r\n  this — exactly.\tNewer one. Middle 1,200 stays. New two!\n\n');
    expect(out.slice(0, a)).toBe(text.slice(0, a));
    expect(out.endsWith(text.slice(b + 8))).toBe(true);
  });

  it('returns the text unchanged with nothing to apply', () => {
    expect(applyRewrites('abc', [])).toBe('abc');
  });

  it('refuses overlapping or out-of-range rewrites', () => {
    expect(() => applyRewrites('abcdef', [{ start: 0, end: 3, text: 'x' }, { start: 2, end: 4, text: 'y' }])).toThrow(RangeError);
    expect(() => applyRewrites('abc', [{ start: 1, end: 9, text: 'x' }])).toThrow(RangeError);
  });
});

describe('diffWords and formatDiff', () => {
  it('marks only the changed words', () => {
    const ops = diffWords('We delve into the landscape.', 'We look at the landscape.');
    expect(ops.filter((o) => o.type !== 'same').map((o) => [o.type, o.text.trim()])).toEqual([
      ['removed', 'delve into'],
      ['added', 'look at'],
    ]);
  });

  it('prints old and new lines with plain markers when colour is off', () => {
    expect(formatDiff('We delve into it.', 'We look at it.', { indent: '  ' })).toBe(
      '  - We [-delve into-] it.\n  + We {+look at+} it.\n',
    );
  });

  it('uses ANSI colour when asked', () => {
    const out = formatDiff('a b', 'a c', { color: true });
    expect(out).toContain('\x1b[31');
    expect(out).toContain('\x1b[32');
  });

  it('copes with very long rewrites', () => {
    const a = Array.from({ length: 3000 }, (_, i) => `w${i}`).join(' ');
    const b = Array.from({ length: 3000 }, (_, i) => `v${i}`).join(' ');
    const ops = diffWords(a, b);
    expect(ops.map((o) => o.type)).toEqual(['removed', 'added']);
  });
});
