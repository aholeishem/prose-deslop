/**
 * Put text in a chat composer and submit it, or copy it when that fails.
 *
 * The field notes only observed real typed keys and a real Return press. A
 * content script cannot type, so this tries, in order: a synthetic paste
 * (ProseMirror and Quill both read clipboardData from paste events), then
 * execCommand('insertText'), then setting a textarea's value. Each step is
 * checked by reading the composer back. Submitting clicks the send button
 * when there is an enabled one, else presses Enter on the composer, then
 * checks that the composer emptied.
 */

import type { SiteAdapter } from './adapters.js';

function composerText(el: HTMLElement): string {
  return el instanceof HTMLTextAreaElement ? el.value : (el.innerText || el.textContent || '');
}

function flat(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** True when the composer now holds (at least the start of) `text`. */
function holds(el: HTMLElement, text: string): boolean {
  const want = flat(text).slice(0, 60);
  return want.length > 0 && flat(composerText(el)).includes(want);
}

function selectAllIn(el: HTMLElement): void {
  const selection = el.ownerDocument.getSelection();
  if (!selection) return;
  const range = el.ownerDocument.createRange();
  range.selectNodeContents(el);
  selection.removeAllRanges();
  selection.addRange(range);
}

function tryPaste(el: HTMLElement, text: string): boolean {
  try {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
    el.dispatchEvent(event);
  } catch {
    return false;
  }
  return holds(el, text);
}

function tryInsertText(el: HTMLElement, text: string): boolean {
  try {
    // execCommand is deprecated but still the one way to type into a rich editor from a script.
    el.ownerDocument.execCommand('insertText', false, text);
  } catch {
    return false;
  }
  return holds(el, text);
}

function trySetValue(el: HTMLElement, text: string): boolean {
  if (!(el instanceof HTMLTextAreaElement)) return false;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  setter?.call(el, text);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return holds(el, text);
}

/** Replace whatever is in the composer with `text`. */
export async function fillComposer(el: HTMLElement, text: string): Promise<boolean> {
  el.focus();
  if (el instanceof HTMLTextAreaElement) return trySetValue(el, text);
  selectAllIn(el);
  if (tryPaste(el, text)) return true;
  // Some editors handle a paste on the next tick; look again before typing it a second way.
  await wait(80);
  if (holds(el, text)) return true;
  selectAllIn(el);
  return tryInsertText(el, text);
}

function pressEnter(el: HTMLElement): void {
  const init: KeyboardEventInit = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true } as KeyboardEventInit;
  el.dispatchEvent(new KeyboardEvent('keydown', init));
  el.dispatchEvent(new KeyboardEvent('keypress', init));
  el.dispatchEvent(new KeyboardEvent('keyup', init));
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function enabled(button: HTMLElement | null): button is HTMLElement {
  return !!button && !(button as HTMLButtonElement).disabled && button.getAttribute('aria-disabled') !== 'true';
}

export type SendOutcome =
  /** Sent: the composer emptied. */
  | 'sent'
  /** The text is in the composer, but it did not go out; the person presses Enter. */
  | 'filled'
  /** No composer, or it would not take the text. */
  | 'failed';

/** Fill the composer and submit. */
export async function sendThroughComposer(adapter: SiteAdapter, doc: Document, text: string): Promise<SendOutcome> {
  const el = adapter.composer(doc);
  if (!el) return 'failed';
  if (!(await fillComposer(el, text))) return 'failed';
  // Let the app notice the input and enable its send button.
  await wait(150);
  const button = adapter.sendButton(doc);
  if (enabled(button)) button.click();
  else pressEnter(adapter.composer(doc) ?? el);
  for (let i = 0; i < 10; i++) {
    await wait(150);
    const now = adapter.composer(doc);
    if (!now || !holds(now, text)) return 'sent';
  }
  return 'filled';
}

/** Copy text to the clipboard, with a hidden-textarea fallback. */
export async function copyText(text: string, doc: Document = document): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = doc.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:-1000px;left:-1000px;opacity:0;';
    doc.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = doc.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}
