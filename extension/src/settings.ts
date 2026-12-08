/// <reference types="chrome" />
/**
 * The little the extension stores, all in chrome.storage.local:
 *
 * - `deslop.sites`: { [host]: false } for sites switched off (on is the default).
 * - `deslop.rewriteConfirmed`: true once the person agreed to the one-time note
 *   about sending a reply's text to the writer's provider.
 * - `deslop.llm`: the writer's own provider, API key and model, for rewrites.
 *   It stays on this computer and goes only to that provider.
 * - `deslop.feedback`: FeedbackRecord[], appended on each thumbs click.
 *
 * The pure helpers at the top are tested; the async ones wrap chrome.storage.
 */

import type { FeedbackRecord } from '../../src/core/feedback.js';
import { parseLlm, type LlmSettings } from './llm-settings.js';
import { withRecord } from './record.js';

export const KEYS = {
  sites: 'deslop.sites',
  rewriteConfirmed: 'deslop.rewriteConfirmed',
  llm: 'deslop.llm',
  feedback: 'deslop.feedback',
} as const;

export type SiteSwitches = Record<string, boolean>;

/** On unless switched off. */
export function isSiteOn(switches: SiteSwitches | undefined, host: string): boolean {
  return switches?.[host] !== false;
}

/** A new switch map with `host` turned on or off. On is stored by removing the entry. */
export function setSiteOn(switches: SiteSwitches | undefined, host: string, on: boolean): SiteSwitches {
  const next: SiteSwitches = { ...(switches ?? {}) };
  if (on) delete next[host];
  else next[host] = false;
  return next;
}

/**
 * What a storage change means for the page on `host`: the new on/off state,
 * or undefined when the change does not touch it.
 */
export function siteChange(
  changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
  host: string,
): boolean | undefined {
  const change = changes[KEYS.sites];
  if (!change) return undefined;
  const before = isSiteOn(change.oldValue as SiteSwitches | undefined, host);
  const after = isSiteOn(change.newValue as SiteSwitches | undefined, host);
  return before === after ? undefined : after;
}

/* ---------- chrome.storage wrappers ---------- */

function area(): chrome.storage.StorageArea | null {
  const c = (globalThis as { chrome?: typeof chrome }).chrome;
  return c?.storage?.local ?? null;
}

async function read<T>(key: string): Promise<T | undefined> {
  const store = area();
  if (!store) return undefined;
  try {
    const got = await store.get(key);
    return got[key] as T | undefined;
  } catch {
    return undefined;
  }
}

async function write(key: string, value: unknown): Promise<void> {
  const store = area();
  if (!store) return;
  await store.set({ [key]: value });
}

export async function readSiteOn(host: string): Promise<boolean> {
  return isSiteOn(await read<SiteSwitches>(KEYS.sites), host);
}

export async function writeSiteOn(host: string, on: boolean): Promise<void> {
  await write(KEYS.sites, setSiteOn(await read<SiteSwitches>(KEYS.sites), host, on));
}

export async function readRewriteConfirmed(): Promise<boolean> {
  return (await read<boolean>(KEYS.rewriteConfirmed)) === true;
}

export async function writeRewriteConfirmed(): Promise<void> {
  await write(KEYS.rewriteConfirmed, true);
}

export async function readLlm(): Promise<LlmSettings | null> {
  return parseLlm(await read<unknown>(KEYS.llm));
}

export async function writeLlm(settings: LlmSettings): Promise<void> {
  await write(KEYS.llm, settings);
}

export async function clearLlm(): Promise<void> {
  const store = area();
  if (store) await store.remove(KEYS.llm);
}

export async function readFeedback(): Promise<FeedbackRecord[]> {
  const stored = await read<FeedbackRecord[]>(KEYS.feedback);
  return Array.isArray(stored) ? stored : [];
}

export async function appendFeedback(record: FeedbackRecord, replaceId?: string): Promise<void> {
  await write(KEYS.feedback, withRecord(await readFeedback(), record, replaceId));
}

/** Delete every stored feedback record. Returns how many there were. */
export async function clearFeedback(): Promise<number> {
  const count = (await readFeedback()).length;
  await write(KEYS.feedback, []);
  return count;
}

/** Call `listener` with the new on/off state whenever the switch for `host` flips. */
export function onSiteSwitch(host: string, listener: (on: boolean) => void): void {
  const c = (globalThis as { chrome?: typeof chrome }).chrome;
  c?.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    const next = siteChange(changes, host);
    if (next !== undefined) listener(next);
  });
}
