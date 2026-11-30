import { describe, expect, it } from 'vitest';
import { extract, mapIsLive, spanToBoundaries, type Extracted } from '../../extension/src/extract.js';
import { lint } from '../../src/core/linter.js';
import { h, rangeText, t, type FakeNode } from './fake-dom.js';

/** Every mapped character equals the DOM character it points at (a collapsed space may stand for any whitespace). */
function expectMapConsistent(x: Extracted): void {
  let last = -1;
  for (const c of x.chunks) {
    expect(c.start).toBeGreaterThanOrEqual(last);
    last = c.start + c.length;
    const fromText = x.text.slice(c.start, c.start + c.length);
    const fromDom = (c.node.nodeValue ?? '').slice(c.offset, c.offset + c.length);
    expect(fromText.length).toBe(c.length);
    for (let i = 0; i < c.length; i++) {
      const a = fromText[i]!;
      const b = fromDom[i]!;
      if (a !== b) expect(a === ' ' && /\s/.test(b)).toBe(true);
    }
  }
}

/** Offsets in the text that no chunk covers. */
function syntheticOffsets(x: Extracted): number[] {
  const mapped = new Set<number>();
  for (const c of x.chunks) for (let i = 0; i < c.length; i++) mapped.add(c.start + i);
  return [...x.text].map((_, i) => i).filter((i) => !mapped.has(i));
}

function boundariesOf(x: Extracted, passage: string) {
  const start = x.text.indexOf(passage);
  if (start < 0) throw new Error(`"${passage}" not in ${JSON.stringify(x.text)}`);
  return spanToBoundaries(x, start, start + passage.length);
}

describe('extract: text shape', () => {
  it('paragraphs are separated by blank lines and whitespace collapses', () => {
    const root = h('div', h('p', '  Hello\n   world. '), '\n  ', h('p', 'Second   one.'));
    const x = extract(root);
    expect(x.text).toBe('Hello world.\n\nSecond one.');
    expectMapConsistent(x);
  });

  it('marks headings with # by level', () => {
    const x = extract(h('div', h('h2', 'Why it matters'), h('p', 'Body text.'), h('h4', 'Small')));
    expect(x.text).toBe('## Why it matters\n\nBody text.\n\n#### Small');
    expectMapConsistent(x);
  });

  it('wraps bold in ** and keeps neighbouring spaces outside the markers', () => {
    const x = extract(h('p', 'Teams need to ', h('strong', 'unlock the power of '), 'flexibility.'));
    expect(x.text).toBe('Teams need to **unlock the power of** flexibility.');
    expectMapConsistent(x);
  });

  it('treats <b> like <strong> and drops empty bold', () => {
    const x = extract(h('p', h('b', 'Morning:'), 'Start early.', h('b', '  ')));
    expect(x.text).toBe('**Morning:**Start early.');
  });

  it('writes list items with "- " and "1. ", tight, with nested lists indented', () => {
    const root = h(
      'div',
      h('p', 'Intro.'),
      h('ul', h('li', 'One'), h('li', h('p', 'Two'), h('ul', h('li', 'Two a'))), h('li', 'Three')),
      h('ol', h('li', 'First'), h('li', 'Second')),
      h('p', 'Outro.'),
    );
    const x = extract(root);
    expect(x.text).toBe('Intro.\n\n- One\n- Two\n  - Two a\n- Three\n\n1. First\n2. Second\n\nOutro.');
    expectMapConsistent(x);
  });

  it('fences code blocks, keeping their whitespace, and backticks inline code', () => {
    const root = h('div', h('p', 'Run ', h('code', 'npm test'), ' first.'), h('pre', h('code', 'const a = 1;\n  return a;')), h('p', 'Done.'));
    const x = extract(root);
    expect(x.text).toBe('Run `npm test` first.\n\n```\nconst a = 1;\n  return a;\n```\n\nDone.');
    expectMapConsistent(x);
  });

  it('code blocks are masked: stock phrases inside them are not flagged', () => {
    const root = h('div', h('p', 'Here is the script.'), h('pre', h('code', "// Let's delve into the ever-evolving landscape")));
    const x = extract(root);
    expect(lint(x.text, { maskBlockquotes: false }).findings).toEqual([]);
  });

  it('prefixes blockquotes with "> "', () => {
    const x = extract(h('div', h('blockquote', h('p', 'Quoted one.'), h('p', 'Quoted two.')), h('p', 'After.')));
    expect(x.text).toBe('> Quoted one.\n>\n> Quoted two.\n\nAfter.');
  });

  it('turns <br> into a line break', () => {
    const x = extract(h('p', h('strong', 'Lead'), h('br'), 'Body'));
    expect(x.text).toBe('**Lead**\nBody');
  });

  it('writes table rows on their own lines with cells separated', () => {
    const x = extract(h('div', h('table', h('tbody', h('tr', h('th', 'Plan'), h('th', 'Price')), h('tr', h('td', 'Pro'), h('td', '$9'))))));
    expect(x.text).toBe('Plan | Price\nPro | $9');
  });

  it('skips buttons, images, svg and hidden content by default', () => {
    const root = h(
      'div',
      h('p', 'Visible ', h('button', 'Copy'), 'text.'),
      h('div', { 'aria-hidden': 'true' }, 'icon label'),
      h('div', { hidden: '' }, 'hidden'),
      h('svg', 'x'),
      h('img'),
    );
    expect(extract(root).text).toBe('Visible text.');
  });

  it('lets a site keep an inline button and drop its own widgets', () => {
    // Gemini's expansion link: a word of the sentence inside a button, with a "?" cue to drop.
    const root = h(
      'p',
      'the ever-evolving ',
      h('response-element', h('expansion-link', h('button', { class: 'ec-anchor' }, h('span', 'landscape'), h('sup', { class: 'ec-cue' }, '?')))),
      ' of remote work.',
      h('sources-carousel-inline', h('button', 'PMC - NIH')),
    );
    const x = extract(root, {
      skip(node) {
        const n = node as FakeNode;
        if (n.nodeName === 'BUTTON' && n.attrs?.class === 'ec-anchor') return false;
        if (n.attrs?.class === 'ec-cue' || n.nodeName === 'SOURCES-CAROUSEL-INLINE') return true;
        return undefined;
      },
    });
    expect(x.text).toBe('the ever-evolving landscape of remote work.');
    const b = boundariesOf(x, 'ever-evolving landscape')!;
    expect(rangeText(root, b)).toBe('ever-evolving landscape');
  });

  it('keeps emoji with variation selectors and curly apostrophes exactly', () => {
    const x = extract(h('p', 'Coffee ☕️ and it’s fine, it\'s fine.'));
    expect(x.text).toBe('Coffee ☕️ and it’s fine, it\'s fine.');
    expectMapConsistent(x);
  });
});

describe('extract: source map', () => {
  it('maps spans across bold, nested inline elements and text node boundaries', () => {
    const root = h(
      'div',
      h('p', 'Great question! ', h('span', "Let's ", h('em', 'delve')), ' into ', h('strong', h('span', 'the ever-evolving'), ' landscape'), '.'),
    );
    const x = extract(root);
    expect(x.text).toBe("Great question! Let's delve into **the ever-evolving landscape**.");
    expectMapConsistent(x);
    expect(rangeText(root, boundariesOf(x, "Let's delve into")!)).toBe("Let's delve into");
    // The span starts on the synthetic "**": the range starts on the first real character instead.
    const withMarker = x.text.indexOf('**the');
    const b = spanToBoundaries(x, withMarker, withMarker + '**the ever-evolving landscape**'.length)!;
    expect(rangeText(root, b)).toBe('the ever-evolving landscape');
  });

  it('maps a span inside a heading and a list item to the right nodes', () => {
    const heading = t('Why it matters');
    const item = t('🚀 Flexibility for all');
    const root = h('div', h('h3', heading), h('ul', h('li', item)));
    const x = extract(root);
    const b = boundariesOf(x, 'it matters')!;
    expect(b.start.node).toBe(heading);
    expect(b.start.offset).toBe(4);
    expect(rangeText(root, b)).toBe('it matters');
    const e = boundariesOf(x, '🚀')!;
    expect(e.start.node).toBe(item);
    expect(rangeText(root, e)).toBe('🚀');
  });

  it('gives null for a span made only of synthetic characters', () => {
    const x = extract(h('div', h('h2', 'Title'), h('p', 'Body')));
    // "## " and the blank line are synthetic.
    expect(spanToBoundaries(x, 0, 3)).toBeNull();
    const gap = x.text.indexOf('\n\n');
    expect(spanToBoundaries(x, gap, gap + 2)).toBeNull();
    expect(spanToBoundaries(x, 5, 5)).toBeNull();
  });

  it('lists every synthetic character: markers, fences and breaks only', () => {
    const x = extract(h('div', h('h1', 'A'), h('ul', h('li', h('b', 'B'))), h('pre', 'C')));
    expect(x.text).toBe('# A\n\n- **B**\n\n```\nC\n```');
    const synthetic = syntheticOffsets(x).map((i) => x.text[i]).join('');
    expect(synthetic).toBe('# \n\n- ****\n\n```\n\n```');
  });

  it('a span covering a whole paragraph through a collapsed space maps back to the DOM text', () => {
    const p = h('p', 'In conclusion,\n    remote work wins.');
    const root = h('div', p);
    const x = extract(root);
    expect(x.text).toBe('In conclusion, remote work wins.');
    expect(rangeText(root, spanToBoundaries(x, 0, x.text.length)!)).toBe('In conclusion,\n    remote work wins.');
  });

  it('linter findings on extracted text convert to ranges that hold the flagged words', () => {
    const root = h(
      'div',
      h('p', 'Great question! ', h('strong', "Let's delve into"), ' the ever-evolving landscape of remote work.'),
      h('ul', h('li', '🚀 One'), h('li', '💡 Two'), h('li', '🔥 Three')),
      h('p', 'I hope this helps!'),
    );
    const x = extract(root);
    const { findings } = lint(x.text, { maskBlockquotes: false });
    expect(findings.length).toBeGreaterThan(0);
    for (const f of findings) {
      for (const span of f.spans ?? [{ start: f.start, end: f.end }]) {
        const b = spanToBoundaries(x, span.start, span.end);
        expect(b).not.toBeNull();
        const domText = rangeText(root, b!).replace(/\s+/g, ' ');
        const flagged = x.text.slice(span.start, span.end).replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
        expect(domText.trim()).toBe(flagged);
      }
    }
  });

  it('mapIsLive notices a node that went away', () => {
    const node = t('Some text here.');
    const x = extract(h('p', node));
    expect(mapIsLive(x, () => true)).toBe(true);
    expect(mapIsLive(x, (n) => n !== node)).toBe(false);
  });
});
