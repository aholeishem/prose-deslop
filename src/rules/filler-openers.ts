import type { Document, Sentence } from '../core/document.js';
import { defineRule, oneLine, phraseRegExp } from '../core/rule-helpers.js';
import { OPENER_SENTENCES, PREAMBLE_CUE, PREAMBLE_LEAD } from '../lang/en/openers.js';

const OPENERS = OPENER_SENTENCES.map((p) => new RegExp(`^${phraseRegExp(p).source}$`, 'iu'));
const LEAD = new RegExp(`^${phraseRegExp(PREAMBLE_LEAD).source}`, 'iu');
const CUE = phraseRegExp(PREAMBLE_CUE);

/** Offset of the next non-whitespace character, so a fix also removes the gap. */
function skipSpace(text: string, from: number): number {
  let i = from;
  while (i < text.length && /\s/.test(text[i]!)) i++;
  return i;
}

function isPreamble(doc: Document, s: Sentence, index: number): boolean {
  const next = doc.sentences[index + 1];
  const block = doc.blocks[s.block]!;
  if (block.type !== 'paragraph' || (next && next.block === s.block)) return false;
  if (!s.text.endsWith(':') || !LEAD.test(s.text)) return false;
  CUE.lastIndex = 0;
  // Only a preamble if something follows it.
  return CUE.test(s.text) && doc.blocks.some((b) => b.start > block.end);
}

export const fillerOpeners = defineRule<Record<string, never>>({
  meta: {
    id: 'filler-openers',
    category: 'tone',
    defaultSeverity: 'error',
    label: 'filler opener',
    description: 'Praise or throat-clearing at the start of a text ("Great question!").',
    explanation: 'Chatbots open by praising the request or announcing the answer, and that opener gets pasted along with the text.',
    languages: ['en'],
    fixable: true,
    weight: 3,
    defaultOptions: {},
  },
  check(doc, ctx) {
    const first = doc.sentences[0];
    if (!first || doc.blocks[first.block]!.type !== 'paragraph') return;

    const deleteSentence = (s: Sentence, message: string) => {
      const end = skipSpace(doc.text, s.end);
      ctx.report({ start: s.start, end: s.end, message, fix: { start: s.start, end, text: '' } });
    };

    // The first sentence, and the second if the first was an opener.
    let i = 0;
    while (i < 2) {
      const s = doc.sentences[i];
      if (!s || s.block !== first.block || !OPENERS.some((re) => re.test(s.text))) break;
      deleteSentence(s, `Filler opener: "${oneLine(s.text)}". Start with the point.`);
      i++;
    }

    // Everything before this sentence was an opener, so a lone colon line here is a preamble.
    const next = doc.sentences[i];
    if (next && isPreamble(doc, next, i)) {
      deleteSentence(next, `Chatbot preamble: "${oneLine(next.text)}". Start with the text itself.`);
    }
  },
});
