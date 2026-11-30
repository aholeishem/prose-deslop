import type { Category, Finding, Severity, Span } from '../../src/core/types.js';

/** A hand-made finding, for tests that need exact spans. */
export function finding(text: string, start: number, end: number, extra: Partial<Finding> = {}): Finding {
  return {
    ruleId: 'fake-word',
    category: 'phrases' as Category,
    severity: 'warn' as Severity,
    label: 'fake word',
    message: 'fake word',
    explanation: '',
    line: 1,
    column: start + 1,
    endLine: 1,
    endColumn: end + 1,
    start,
    end,
    text: text.slice(start, end),
    ...extra,
  };
}

/** Span of the first occurrence of `needle` (or the nth). */
export function spanOf(text: string, needle: string, nth = 0): Span {
  let at = -1;
  for (let i = 0; i <= nth; i++) at = text.indexOf(needle, at + 1);
  if (at === -1) throw new Error(`"${needle}" not in text`);
  return { start: at, end: at + needle.length };
}

/** The passages in a user prompt, by id. */
export function passagesIn(user: string): { id: number; text: string }[] {
  const out: { id: number; text: string }[] = [];
  const re = /Passage (\d+)\n[\s\S]*?(?:Passage|Document) to rewrite:\n<<<\n([\s\S]*?)\n>>>/g;
  for (const m of user.matchAll(re)) out.push({ id: Number(m[1]), text: m[2]! });
  return out;
}

/** A model answer rewriting every passage with `fn`. */
export function answer(user: string, fn: (text: string, id: number) => string): string {
  return JSON.stringify(passagesIn(user).map((p) => ({ id: p.id, rewrite: fn(p.text, p.id) })));
}

/** An OpenAI chat-completions response body. */
export function chatResponse(content: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}
