import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { lint } from '../../src/core/linter.js';
import type { LintResult } from '../../src/core/types.js';
import { builtinRules } from '../../src/rules/index.js';
import {
  FINGERPRINT_KEY,
  STDIN_URI,
  formatSarif,
  hash53,
  toArtifactUri,
  toSarif,
} from '../../src/formatters/sarif.js';
import { wordRule } from '../engine/fake-rules.js';
import { validateSarif } from './validate.js';

const tool = { name: 'prose-deslop', version: '9.9.9' };
const slopDir = path.resolve(__dirname, '../../fixtures/slop');
const slopFiles = readdirSync(slopDir)
  .filter((f) => f.endsWith('.md'))
  .sort();
const slop = slopFiles.map((f) => {
  const text = readFileSync(path.join(slopDir, f), 'utf8');
  return { text, result: lint(text, { filePath: `fixtures/slop/${f}` }) };
});

/** The text a 1-based, UTF-16 line/column region covers. */
function textAt(source: string, r: { startLine: number; startColumn: number; endLine: number; endColumn: number }): string {
  const starts = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') starts.push(i + 1);
  const from = starts[r.startLine - 1]! + r.startColumn - 1;
  const to = starts[r.endLine - 1]! + r.endColumn - 1;
  return source.slice(from, to);
}

describe('toSarif structure', () => {
  const log = toSarif(
    slop.map((s) => s.result),
    { tool, sources: slop.map((s) => s.text) },
  );

  it('passes the hand-written SARIF 2.1.0 checks', () => {
    expect(validateSarif(log)).toEqual([]);
    expect(validateSarif(JSON.parse(formatSarif([], { tool })))).toEqual([]);
  });

  it('has one run with the driver, rules from the registry and utf16 columns', () => {
    expect(log.version).toBe('2.1.0');
    expect(log.runs).toHaveLength(1);
    const run = log.runs[0];
    expect(run.columnKind).toBe('utf16CodeUnits');
    expect(run.tool.driver.name).toBe('prose-deslop');
    expect(run.tool.driver.version).toBe('9.9.9');
    expect('informationUri' in run.tool.driver).toBe(false);
    expect(run.tool.driver.rules.map((r) => r.id)).toEqual(builtinRules.map((r) => r.meta.id));
    const stock = builtinRules.find((r) => r.meta.id === 'stock-phrases')!;
    const d = run.tool.driver.rules.find((r) => r.id === 'stock-phrases')!;
    expect(d.shortDescription.text).toBe(stock.meta.label);
    expect(d.fullDescription.text).toBe(stock.meta.description);
    expect(d.help.text).toBe(stock.meta.explanation);
    expect(d.properties.category).toBe(stock.meta.category);
    expect(['error', 'warning', 'none']).toContain(d.defaultConfiguration.level);
  });

  it('adds informationUri only when given', () => {
    const withUri = toSarif([], { tool, informationUri: 'https://example.org/prose-deslop' });
    expect(withUri.runs[0].tool.driver.informationUri).toBe('https://example.org/prose-deslop');
  });

  it('writes one result per finding, across several files, with matching levels and indexes', () => {
    const findings = slop.flatMap((s) => s.result.findings);
    const run = log.runs[0];
    expect(run.results).toHaveLength(findings.length);
    expect(findings.length).toBeGreaterThan(30);
    run.results.forEach((r, i) => {
      const f = findings[i]!;
      expect(r.ruleId).toBe(f.ruleId);
      expect(run.tool.driver.rules[r.ruleIndex]!.id).toBe(f.ruleId);
      expect(r.level).toBe(f.severity === 'error' ? 'error' : 'warning');
      expect(r.message.text).toContain(f.label);
    });
    const uris = new Set(run.results.map((r) => r.locations[0]!.physicalLocation.artifactLocation.uri));
    expect(uris.size).toBeGreaterThan(1);
  });

  it('points every region at the matched text', () => {
    const run = log.runs[0];
    for (const r of run.results) {
      for (const loc of [...r.locations, ...(r.relatedLocations ?? [])]) {
        const { artifactLocation, region } = loc.physicalLocation;
        const source = slop[artifactLocation.index]!.text;
        const byOffset = source.slice(region.charOffset, region.charOffset + region.charLength);
        expect(textAt(source, region as Required<typeof region>)).toBe(byOffset);
        expect(byOffset.length).toBeGreaterThan(0);
      }
    }
  });

  it('carries each file score as a run property', () => {
    const scores = log.runs[0].properties.scores;
    expect(scores).toHaveLength(slop.length);
    expect(scores[0]).toEqual({
      uri: `fixtures/slop/${slopFiles[0]}`,
      score: slop[0]!.result.score.value,
      band: slop[0]!.result.score.band,
      lowConfidence: slop[0]!.result.score.lowConfidence,
      wordCount: slop[0]!.result.wordCount,
    });
  });
});

describe('aggregated findings', () => {
  it('puts the first passage in locations and the rest in relatedLocations', () => {
    const text = 'One — two — three — four — five — six — seven. '.repeat(3) + 'More words to pad the text out.\n';
    const result = lint(text, { filePath: 'dash.md' });
    const agg = result.findings.find((f) => f.spans && f.spans.length > 1);
    expect(agg).toBeDefined();
    const log = toSarif([result], { tool, sources: [text] });
    const r = log.runs[0].results.find((x) => x.ruleId === agg!.ruleId)!;
    expect(r.locations).toHaveLength(1);
    expect(r.locations[0]!.physicalLocation.region.charOffset).toBe(agg!.spans![0]!.start);
    expect(r.relatedLocations).toHaveLength(agg!.spans!.length - 1);
    expect(r.relatedLocations!.map((l) => l.physicalLocation.region.charOffset)).toEqual(agg!.spans!.slice(1).map((s) => s.start));
    expect(r.relatedLocations!.every((l) => l.physicalLocation.region.startLine === 1)).toBe(true);
    expect(validateSarif(log)).toEqual([]);
  });

  it('falls back to character offsets when the source text is not given', () => {
    const text = 'One — two — three — four — five — six — seven. '.repeat(3);
    const log = toSarif([lint(text, { filePath: 'dash.md' })], { tool });
    const related = log.runs[0].results.flatMap((r) => r.relatedLocations ?? []);
    expect(related.length).toBeGreaterThan(0);
    expect(related[0]!.physicalLocation.region.startLine).toBeUndefined();
    expect(validateSarif(log)).toEqual([]);
  });
});

describe('stdin, columns and fixes', () => {
  it('uses a placeholder uri for stdin', () => {
    const result = lint('We delve.', { rules: [wordRule] });
    const log = toSarif([result], { tool, rules: [wordRule], sources: ['We delve.'] });
    const r = log.runs[0].results.find((x) => x.ruleId === 'fake-word')!;
    expect(r.locations[0]!.physicalLocation.artifactLocation.uri).toBe(STDIN_URI);
    expect(log.runs[0].properties.scores[0]!.uri).toBe(STDIN_URI);
    // A plugin passed in is described like a built-in.
    expect(log.runs[0].tool.driver.rules.at(-1)!.id).toBe('fake-word');
  });

  it('counts columns in UTF-16 code units', () => {
    const text = '😀 x\n🎉🎉 delve here';
    const log = toSarif([lint(text, { rules: [wordRule], filePath: 'e.md' })], { tool, sources: [text] });
    const region = log.runs[0].results.find((x) => x.ruleId === 'fake-word')!.locations[0]!.physicalLocation.region;
    expect(region).toMatchObject({ startLine: 2, startColumn: 6, endLine: 2, endColumn: 11 });
  });

  it('describes a rule seen only in findings', () => {
    const log = toSarif([lint('We delve.', { rules: [wordRule], filePath: 'a.md' })], { tool });
    const d = log.runs[0].tool.driver.rules.find((r) => r.id === 'fake-word')!;
    expect(d.shortDescription.text).toBe('fake word');
  });

  it('turns deterministic fixes into SARIF fixes', () => {
    const text = 'Line one.\nWe delve.';
    const log = toSarif([lint(text, { rules: [wordRule], filePath: 'a.md' })], { tool, rules: [wordRule], sources: [text] });
    const r = log.runs[0].results.find((x) => x.ruleId === 'fake-word')!;
    expect(r.fixes).toHaveLength(1);
    const change = r.fixes![0]!.artifactChanges[0]!;
    expect(change.artifactLocation.uri).toBe('a.md');
    expect(change.replacements[0]).toEqual({
      deletedRegion: { startLine: 2, startColumn: 4, endLine: 2, endColumn: 9, charOffset: 13, charLength: 5 },
      insertedContent: { text: 'dig' },
    });
    expect(validateSarif(log)).toEqual([]);
  });
});

describe('artifact uris', () => {
  it.each([
    ['docs/a.md', 'docs/a.md'],
    ['./docs/a.md', 'docs/a.md'],
    ['docs\\win\\a.md', 'docs/win/a.md'],
    ['my notes/draft #1.md', 'my%20notes/draft%20%231.md'],
    ['100%.md', '100%25.md'],
    ['naïve café.md', 'na%C3%AFve%20caf%C3%A9.md'],
    ['what?[x].md', 'what%3F%5Bx%5D.md'],
    ['a:b.md', 'a%3Ab.md'],
    ['/home/me/a b.md', 'file:///home/me/a%20b.md'],
    ['C:\\Users\\me\\a.md', 'file:///C:/Users/me/a.md'],
  ])('%s -> %s', (input, uri) => {
    expect(toArtifactUri(input)).toBe(uri);
  });

  it('keeps special-character paths valid in a whole report', () => {
    const result = lint('We delve.', { rules: [wordRule], filePath: 'my notes/draft #1 (ünïcode).md' });
    expect(validateSarif(toSarif([result], { tool }))).toEqual([]);
  });
});

describe('fingerprints', () => {
  const fingerprints = (result: LintResult) =>
    toSarif([result], { tool })
      .runs[0].results.filter((r) => r.ruleId === 'fake-word')
      .map((r) => ({ fp: r.partialFingerprints[FINGERPRINT_KEY]!, line: r.locations[0]!.physicalLocation.region.startLine }));

  const base = 'Intro line.\n\nWe delve into it.\nThen we delve again.\n';

  it('stay the same when unrelated lines are added above', () => {
    const before = fingerprints(lint(base, { rules: [wordRule], filePath: 'a.md' }));
    const after = fingerprints(lint(`A new paragraph.\n\nAnother one.\n\n${base}`, { rules: [wordRule], filePath: 'a.md' }));
    expect(before.map((x) => x.fp)).toEqual(after.map((x) => x.fp));
    expect(before.map((x) => x.line)).not.toEqual(after.map((x) => x.line));
  });

  it('ignore case and whitespace in the match, and number repeats', () => {
    const one = fingerprints(lint(base, { rules: [wordRule], filePath: 'a.md' }));
    const two = fingerprints(lint(base.replace('We delve', 'We DELVE'), { rules: [wordRule], filePath: 'a.md' }));
    expect(one.map((x) => x.fp)).toEqual(two.map((x) => x.fp));
    expect(one[0]!.fp).toMatch(/^[0-9a-f]{14}:0$/);
    expect(one[1]!.fp).toBe(one[0]!.fp.replace(/:0$/, ':1'));
  });

  it('differ between rules and between matched texts', () => {
    expect(hash53('a\u0000delve')).not.toBe(hash53('b\u0000delve'));
    expect(hash53('a\u0000delve')).not.toBe(hash53('a\u0000dig'));
    expect(hash53('same')).toBe(hash53('same'));
  });
});
