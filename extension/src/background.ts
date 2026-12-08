/// <reference types="chrome" />
/**
 * The extension's one network path: the Deslop and Ask me requests.
 *
 * The content script cannot call a model itself (the chat site's own CORS and
 * CSP rules would apply), so it hands the reply's text to this worker. The
 * worker runs the rewrite here, calling the writer's own provider with the
 * writer's own API key, and passes the answer back. Ask me makes two calls:
 * one for the questions, then one rewrite with the writer's answers. Nothing
 * else in the extension talks to the network.
 */

import { rewrite, ask } from '../../src/server/rewrite.js';
import type { WriterAnswer } from '../../src/fix/index.js';
import { describeError, providerFor } from './llm.js';
import { isAskRequest, isOptionsRequest, isRewriteRequest, NEEDS_KEY, type AskReply, type RewriteReply } from './rewrite.js';
import { readLlm } from './settings.js';

const TIMEOUT_MS = 120_000;

/** Run `job` with the writer's own provider, or say that a key is needed. */
async function withProvider<T>(
  job: (provider: ReturnType<typeof providerFor>, signal: AbortSignal) => Promise<T>,
): Promise<{ ok: true; result: T } | { ok: false; message: string }> {
  const settings = await readLlm();
  if (!settings) return { ok: false, message: NEEDS_KEY };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return { ok: true, result: await job(providerFor(settings), controller.signal) };
  } catch (error) {
    return { ok: false, message: describeError(error) };
  } finally {
    clearTimeout(timer);
  }
}

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  // Only our own content scripts, never a web page.
  if (sender.id !== chrome.runtime.id) return false;
  if (isOptionsRequest(message)) {
    void chrome.runtime.openOptionsPage();
    return false;
  }
  if (isRewriteRequest(message)) {
    const answers = new Map<number, WriterAnswer>((message.answers ?? []).map((a) => [a.id, { question: a.question, answer: a.answer }]));
    void withProvider((provider, signal) => rewrite(message.text, { provider, signal, answers })).then((r) => sendResponse(r as RewriteReply));
    return true;
  }
  if (isAskRequest(message)) {
    void withProvider((provider, signal) => ask(message.text, { provider, signal })).then((r) => sendResponse(r as AskReply));
    return true;
  }
  return false;
});
