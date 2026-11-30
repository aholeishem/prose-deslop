import { score } from './score.js';
import type { Finding } from './types.js';

/**
 * Prompts a person pastes into any chatbot to get a rewrite that drops the
 * flagged patterns. Pure and isomorphic: the web page, the extension and the
 * CLI all build the same message.
 *
 * The fixed wording here is itself checked by `lint` in the tests, so edits
 * must keep it free of the patterns the linter flags (and of em dashes).
 */

/** At most this many pattern groups are listed; the rest are counted. */
export const PROMPT_MAX_GROUPS = 8;
/** At most this many quoted passages per group. */
export const PROMPT_MAX_QUOTES = 4;
/** Quoted passages longer than this are shortened. */
export const PROMPT_QUOTE_WIDTH = 90;

interface Group {
  label: string;
  explanation: string;
  passages: string[];
  /** How often each quoted passage occurs. */
  repeats: Map<string, number>;
  summaries: string[];
  count: number;
  points: number;
}

function shorten(passage: string): string {
  const flat = passage.replace(/\s+/g, ' ').trim();
  return flat.length > PROMPT_QUOTE_WIDTH ? `${flat.slice(0, PROMPT_QUOTE_WIDTH - 3).trimEnd()}...` : flat;
}

/** The passages a finding covers, read from the source text when we have it. */
function passagesOf(finding: Finding, text: string | undefined): string[] {
  if (text !== undefined && finding.spans && finding.spans.length > 0) {
    return finding.spans.map((s) => text.slice(s.start, s.end));
  }
  return [finding.text];
}

function groupFindings(findings: readonly Finding[], text: string | undefined): Group[] {
  // Each rule's share of the score, at a fixed length, so the list leads with what costs most.
  const { byRule } = score(findings, 100);
  const groups = new Map<string, Group>();
  const seenRules = new Set<string>();
  for (const f of findings) {
    let g = groups.get(f.label);
    if (!g) {
      g = { label: f.label, explanation: f.explanation, passages: [], repeats: new Map(), summaries: [], count: 0, points: 0 };
      groups.set(f.label, g);
    }
    if (!seenRules.has(f.ruleId)) {
      seenRules.add(f.ruleId);
      g.points += byRule[f.ruleId] ?? 0;
    }
    const passages = passagesOf(f, text);
    g.count += f.spans && f.spans.length > 0 ? f.spans.length : 1;
    if (f.summary) {
      if (!g.summaries.includes(f.summary)) g.summaries.push(f.summary);
      continue;
    }
    for (const p of passages) {
      const q = shorten(p);
      if (!q) continue;
      if (!g.repeats.has(q)) g.passages.push(q);
      g.repeats.set(q, (g.repeats.get(q) ?? 0) + 1);
    }
  }
  // Biggest share of the score first, then most passages; ties keep text order.
  return [...groups.values()].sort((a, b) => b.points - a.points || b.count - a.count);
}

function describeGroup(g: Group): string {
  const parts: string[] = [];
  if (g.summaries.length > 0) parts.push(g.summaries.join('; '));
  if (g.passages.length > 0) {
    const shown = g.passages.slice(0, PROMPT_MAX_QUOTES).map((p) => {
      const n = g.repeats.get(p) ?? 1;
      return n > 1 ? `"${p}" (${n} times)` : `"${p}"`;
    });
    const more = g.passages.length - shown.length;
    parts.push(more > 0 ? `${shown.join(', ')} and ${more} more` : shown.join(', '));
  }
  const detail = parts.length > 0 ? `: ${parts.join('. ')}` : '';
  return `- ${g.label}${detail}\n  Why it reads as machine-made: ${g.explanation}`;
}

function patternList(findings: readonly Finding[], text: string | undefined): string {
  const groups = groupFindings(findings, text);
  const shown = groups.slice(0, PROMPT_MAX_GROUPS).map(describeGroup);
  const rest = groups.length - PROMPT_MAX_GROUPS;
  if (rest > 0) shown.push(`- ${rest} smaller ${rest === 1 ? 'pattern' : 'patterns'} not listed here`);
  return shown.join('\n');
}

const KEEP = [
  'Keep every fact, number, name and link exactly as given.',
  'Keep the meaning, the language, the format (line breaks, lists, headings) and roughly the same length.',
  'Change only what you need to change to remove the patterns listed.',
];

/** A message to paste into any chatbot, with the text, asking for a rewrite without the flagged patterns. */
export function buildRewritePrompt(text: string, findings: Finding[]): string {
  if (findings.length === 0) return '';
  return [
    'Please rewrite the text at the end of this message so it sounds like a person wrote it.',
    '',
    'A style checker flagged these patterns in it:',
    patternList(findings, text),
    '',
    'How to rewrite it:',
    ...KEEP.map((k) => `- ${k}`),
    '- Reply with the rewritten text and nothing else. Do not add an introduction before it or notes after it.',
    '',
    'The text:',
    '"""',
    text.trim(),
    '"""',
  ].join('\n');
}

/** The same request as a follow-up in a chat that already holds the text ("Rewrite your previous reply ..."). */
export function buildFollowUpPrompt(findings: Finding[]): string {
  if (findings.length === 0) return '';
  return [
    'Rewrite your previous reply so it sounds like a person wrote it.',
    '',
    'A style checker flagged these patterns in it:',
    patternList(findings, undefined),
    '',
    'How to rewrite it:',
    ...KEEP.map((k) => `- ${k}`),
    '- Reply with the rewritten text and nothing else. Do not add an introduction before it or notes after it.',
  ].join('\n');
}
