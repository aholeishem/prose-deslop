/// <reference types="chrome" />
/**
 * The extension's one network path: the Deslop button's rewrite request.
 *
 * The content script cannot call the API itself (the chat site's own CORS and
 * CSP rules would apply), so it hands the reply's text to this worker, which
 * posts it to the Deslop rewrite API and passes the answer back. Nothing else
 * in the extension talks to the network.
 */

import { REWRITE_API_TOKEN, REWRITE_API_URL } from '../../src/browser/config.js';
import { isRewriteRequest, rewriteEndpoint, type RewriteReply } from './rewrite.js';

const TIMEOUT_MS = 120_000;

async function callApi(text: string): Promise<RewriteReply> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(rewriteEndpoint(REWRITE_API_URL), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(REWRITE_API_TOKEN ? { authorization: `Bearer ${REWRITE_API_TOKEN}` } : {}),
      },
      body: JSON.stringify({ text }),
      signal: controller.signal,
    });
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !body) {
      const message = typeof body?.message === 'string' ? body.message : `The rewrite service answered ${res.status}.`;
      return { ok: false, message };
    }
    return { ok: true, result: body as unknown as Extract<RewriteReply, { ok: true }>['result'] };
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === 'AbortError';
    return { ok: false, message: aborted ? 'The rewrite took too long.' : "Couldn't reach the rewrite service." };
  } finally {
    clearTimeout(timer);
  }
}

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  // Only our own content scripts, never a web page.
  if (sender.id !== chrome.runtime.id || !isRewriteRequest(message)) return false;
  void callApi(message.text).then(sendResponse);
  return true;
});
