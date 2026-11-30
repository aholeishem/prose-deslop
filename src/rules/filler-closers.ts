import type { Block, Document, Sentence } from '../core/document.js';
import { defineRule, oneLine, phraseRegExp } from '../core/rule-helpers.js';
import { EDIT_CUE, SIGN_OFFS, SUMMARY_OPENERS } from '../lang/en/closers.js';

export interface FillerClosersOptions {
  /** Also flag "In conclusion," and similar words opening the last paragraph. */
  summaryOpeners: boolean;
}

const SIGN_OFF_RES = SIGN_OFFS.map((s) => ({ ...s, re: new RegExp(`^${phraseRegExp(s.start).source}`, 'iu') }));
const CUE = new RegExp(phraseRegExp(EDIT_CUE).source, 'iu');
const QUESTION = /\?[^\p{L}\p{N}]*$/u;
const SUMMARY = new RegExp(`^${phraseRegExp(SUMMARY_OPENERS).source}\\s*,`, 'iu');

export function isSignOff(sentence: string): boolean {
  return SIGN_OFF_RES.some(
    (s) => s.re.test(sentence) && (!s.cue || CUE.test(sentence)) && (!s.question || QUESTION.test(sentence)),
  );
}

/** Blank lines, thematic breaks ("---") and nothing else. */
function onlyBreaks(text: string): boolean {
  return /^(?:\s|[-*_](?:[ \t]*[-*_]){2,})*$/.test(text);
}

function sentencesOf(doc: Document, blockIndex: number): Sentence[] {
  return doc.sentences.filter((s) => s.block === blockIndex);
}

export const fillerClosers = defineRule<FillerClosersOptions>({
  meta: {
    id: 'filler-closers',
    category: 'tone',
    defaultSeverity: 'error',
    label: 'filler closer',
    description: 'A chatbot sign-off at the end of a text ("Let me know if you want me to adjust the tone.").',
    explanation:
      'Chatbots end by offering more edits or explaining their draft, and that offer gets pasted along with the text.',
    languages: ['en'],
    fixable: true,
    weight: 3,
    defaultOptions: { summaryOpeners: true },
  },
  check(doc, ctx) {
    const blocks = doc.blocks;
    if (blocks.length === 0) return;

    // The closing paragraph: the last block, or the paragraph before a trailing list
    // when that paragraph ends in an offer ("Want to tailor this further?" then options).
    let closing = blocks.length - 1;
    while (closing >= 0 && blocks[closing]!.type === 'list-item') closing--;
    if (closing < 0 || blocks[closing]!.type !== 'paragraph') return;
    const hasMenu = closing < blocks.length - 1;

    const sentences = sentencesOf(doc, closing);
    let contentEnd = closing; // the last block that is still the writer's own text
    const firstHit = sentences.findIndex((s) => isSignOff(s.text));
    if (firstHit >= 0 && (!hasMenu || isSignOff(sentences[sentences.length - 1]!.text))) {
      const s = sentences[firstHit]!;
      const block = blocks[closing]!;
      const end = hasMenu ? blocks[blocks.length - 1]!.end : block.end;
      let fixStart = s.start;
      if (firstHit > 0) {
        fixStart = sentences[firstHit - 1]!.end;
      } else {
        const prev: Block | undefined = blocks[closing - 1];
        if (prev && onlyBreaks(doc.text.slice(prev.end, block.start))) fixStart = prev.end;
        contentEnd = closing - 1;
      }
      ctx.report({
        start: s.start,
        end,
        message: `Left over from a chatbot reply: "${oneLine(s.text)}". Delete it before you publish.`,
        fix: { start: fixStart, end, text: '' },
      });
    } else if (hasMenu) {
      // The text ends in a list, so there is no closing paragraph to judge.
      return;
    }

    if (!ctx.options.summaryOpeners || contentEnd < 1) return;
    const last = blocks[contentEnd]!;
    if (last.type !== 'paragraph') return;
    const first = sentencesOf(doc, contentEnd)[0];
    if (!first) return;
    const m = SUMMARY.exec(first.text);
    if (!m) return;
    const phrase = m[0].replace(/\s*,$/, '');
    ctx.report({
      start: first.start,
      end: first.start + m[0].length,
      message: `"${oneLine(phrase)}," announces a wrap-up. End on your last real point instead.`,
    });
  },
});
