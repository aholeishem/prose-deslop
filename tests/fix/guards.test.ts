import { describe, expect, it, vi } from 'vitest';
import { lint } from '../../src/core/linter.js';
import { checkRewrite, checkText, contribution, protectedTokens } from '../../src/fix/guards.js';
import { planUnits } from '../../src/fix/plan.js';

vi.mock('../../src/rules/index.js', async () => {
  const fake = await import('../engine/fake-rules.js');
  return { builtinRules: [fake.wordRule, fake.errorRule] };
});

const failed = (original: string, rewrite: string, heading = false) =>
  checkText(original, rewrite, { heading }).map((f) => f.guard);

describe('protectedTokens', () => {
  it('finds numbers, URLs, link targets, code, emails and names', () => {
    const t = protectedTokens(
      'In 2024 Acme paid $1,200.50 for 10% of `npm test` at [the site](https://a.io/x) and www.b.org, mail ops@a.io. The NASA team uses GitHub.',
    );
    expect(t.numbers).toEqual(['2024', '$1,200.50', '10%']);
    expect(t.urls).toEqual(['https://a.io/x', 'www.b.org']);
    expect(t.links).toEqual(['https://a.io/x']);
    expect(t.code).toEqual(['`npm test`']);
    expect(t.emails).toEqual(['ops@a.io']);
    expect(t.names).toEqual(['Acme', 'NASA', 'GitHub']);
  });

  it('does not count sentence-opening capitals or "I" as names', () => {
    expect(protectedTokens('The cat sat. Then I left! Why? - Bullet text').names).toEqual([]);
  });

  it('only counts acronyms and mixed case in headings', () => {
    expect(protectedTokens('Why We Use The API On GitHub', { heading: true }).names).toEqual(['API', 'GitHub']);
  });
});

describe('checkText', () => {
  const original = 'In 2024 Acme shipped `v2` to 1,200 users at [docs](https://a.io), said ops@a.io.';

  it('passes a careful rewrite', () => {
    expect(failed(original, 'Acme shipped `v2` to 1,200 users in 2024 at [docs](https://a.io), said ops@a.io.')).toEqual([]);
  });

  it('fails an empty rewrite', () => {
    expect(failed(original, '   ')).toEqual(['empty']);
  });

  it('fails an identical rewrite', () => {
    expect(failed(original, `  ${original}\n`)).toEqual(['identical']);
  });

  it('fails a rewrite far shorter or longer than the original', () => {
    expect(failed('A fairly long sentence that says a few things.', 'Short.')).toContain('length');
    expect(failed('Short one.', 'Short one, which now goes on and on and on.')).toContain('length');
    expect(checkText('Short one.', 'Short one, now longer.', { bounds: { min: 0.1, max: 5 } })).toEqual([]);
  });

  it('fails a dropped or changed number', () => {
    const f = checkText(original, original.replace('1,200', '1200'));
    expect(f.map((x) => x.guard)).toEqual(['numbers']);
    expect(f[0]!.message).toBe('dropped the number "1,200"');
  });

  it('fails a dropped URL and link target', () => {
    expect(failed(original, original.replace('[docs](https://a.io)', 'the docs'))).toEqual(['urls', 'links']);
  });

  it('fails dropped inline code', () => {
    expect(failed(original, original.replace('`v2`', 'v2'))).toEqual(['code']);
  });

  it('fails a dropped email address', () => {
    expect(failed(original, original.replace(', said ops@a.io', ''))).toEqual(['emails']);
  });

  it('fails a dropped name', () => {
    const f = checkText(original, original.replace('Acme', 'the company'));
    expect(f.map((x) => x.guard)).toEqual(['names']);
    expect(f[0]!.message).toBe('dropped the name "Acme"');
  });

  it('lets headings change case', () => {
    expect(failed('Why We Use The API', 'Why we use the API', true)).toEqual([]);
    expect(failed('Why We Use The API', 'Why we use it', true)).toEqual(['names']);
  });

  it('fails a rewrite that adds em dashes', () => {
    expect(failed('It is fast, and cheap.', 'It is fast — and cheap.')).toEqual(['em-dashes']);
    expect(failed('It is fast — and cheap.', 'It is fast — and very cheap.')).toEqual([]);
  });
});

describe('checkRewrite', () => {
  const text = 'Intro here. The landscape is vast and we see it. Outro here.';
  const unit = planUnits(text, lint(text).findings)[0]!;

  it('passes when the flagged pattern is gone and reports the new score', () => {
    const r = checkRewrite({ text, unit, rewrite: 'The terrain is vast and we see it.' });
    expect(r.passed).toBe(true);
    expect(r.failed).toEqual([]);
    expect(r.contribution).toEqual({ before: 2, after: 0 });
    expect(r.score).toBe(0);
  });

  it('fails when the rewrite still has the pattern', () => {
    const r = checkRewrite({ text, unit, rewrite: 'The landscape is wide and we see it.' });
    expect(r.passed).toBe(false);
    expect(r.failed).toEqual([{ guard: 'lint', message: 'did not remove the flagged patterns' }]);
  });

  it('fails when the rewrite adds slop', () => {
    const r = checkRewrite({ text, unit, rewrite: 'The landscape we delve is vast, a landscape.' });
    expect(r.failed.map((f) => f.guard)).toContain('lint');
    expect(r.failed.find((f) => f.guard === 'lint')!.message).toBe('added new slop patterns');
  });

  it('weighs errors double in the contribution', () => {
    const findings = lint('landscape delve').findings;
    expect(contribution(findings, { start: 0, end: 15 })).toBe(3);
    expect(contribution(findings, { start: 10, end: 15 })).toBe(1);
  });
});
