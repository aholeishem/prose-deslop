/// <reference types="chrome" />
/**
 * The extension's one network path: the Deslop and Ask me requests.
 *
 * The content script cannot call the API itself (the chat site's own CORS and
 * CSP rules would apply), so it hands the reply's text to this worker, which
 * posts it to the Deslop rewrite API and passes the answer back. Ask me makes
 * two calls to the same API: one for the questions, then one rewrite with the
 * writer's answers. Nothing else in the extension talks to the network.
 */

import { REWRITE_API_TOKEN, REWRITE_API_URL } from '../../src/browser/config.js';
import { askEndpoint, isAskRequest, isRewriteRequest, rewriteEndpoint, type AskReply, type RewriteReply } from './rewrite.js';

const TIMEOUT_MS = 120_000;

type Reply<T> = { ok: true; result: T } | { ok: false; message: string };

/** POST `body` to one of the API's endpoints and return its JSON, or a message saying what went wrong. */
async function callApi<T>(endpoint: string, body: unknown): Promise<Reply<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(REWRITE_API_TOKEN ? { authorization: `Bearer ${REWRITE_API_TOKEN}` } : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !json) {
      const message = typeof json?.message === 'string' ? json.message : `The rewrite service answered ${res.status}.`;
      return { ok: false, message };
    }
    return { ok: true, result: json as unknown as T };
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === 'AbortError';
    return { ok: false, message: aborted ? 'The rewrite took too long.' : "Couldn't reach the rewrite service." };
  } finally {
    clearTimeout(timer);
  }
}

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  // Only our own content scripts, never a web page.
  if (sender.id !== chrome.runtime.id) return false;
  if (isRewriteRequest(message)) {
    const body = { text: message.text, ...(message.answers && message.answers.length > 0 ? { answers: message.answers } : {}) };
    void callApi<Extract<RewriteReply, { ok: true }>['result']>(rewriteEndpoint(REWRITE_API_URL), body).then(sendResponse);
    return true;
  }
  if (isAskRequest(message)) {
    void callApi<Extract<AskReply, { ok: true }>['result']>(askEndpoint(REWRITE_API_URL), { text: message.text }).then(sendResponse);
    return true;
  }
  return false;
});
