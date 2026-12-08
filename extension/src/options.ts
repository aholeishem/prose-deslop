/// <reference types="chrome" />
/**
 * The settings page: choose a provider, paste your own API key, optionally
 * name a model. Saving asks the browser for permission to reach that one
 * provider's address, so the extension holds no other network access.
 */

import { PROVIDERS, PROVIDER_NAMES, type LlmProvider } from './llm-settings.js';
import { clearLlm, readLlm, writeLlm } from './settings.js';

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}

const form = $<HTMLFormElement>('form');
const provider = $<HTMLSelectElement>('provider');
const key = $<HTMLInputElement>('key');
const model = $<HTMLInputElement>('model');
const modelHint = $('model-hint');
const status = $('status');

function say(text: string, kind: 'ok' | 'bad' | '' = ''): void {
  status.textContent = text;
  status.className = `status ${kind}`.trim();
}

function current(): LlmProvider {
  return provider.value as LlmProvider;
}

function syncModel(): void {
  const info = PROVIDERS[current()];
  model.placeholder = info.defaultModel;
  modelHint.textContent = `Leave empty to use ${info.defaultModel}.`;
}

for (const name of PROVIDER_NAMES) {
  const option = document.createElement('option');
  option.value = name;
  option.textContent = PROVIDERS[name].label;
  provider.append(option);
}
provider.addEventListener('change', syncModel);
syncModel();

void readLlm().then((saved) => {
  if (!saved) return;
  provider.value = saved.provider;
  model.value = saved.model;
  key.placeholder = 'A key is saved. Paste a new one to replace it.';
  syncModel();
  say('A key is saved on this computer.', 'ok');
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  void (async () => {
    const saved = await readLlm();
    const apiKey = key.value.trim() || (saved && saved.provider === current() ? saved.apiKey : '');
    if (!apiKey) {
      say('Paste your API key first.', 'bad');
      return;
    }
    const origins = [`${PROVIDERS[current()].origin}/*`];
    const granted = await chrome.permissions.request({ origins }).catch(() => false);
    if (!granted) {
      say(`Deslop needs your permission to reach ${PROVIDERS[current()].label}. Press Save again and allow it.`, 'bad');
      return;
    }
    await writeLlm({ provider: current(), apiKey, model: model.value.trim() });
    key.value = '';
    key.placeholder = 'A key is saved. Paste a new one to replace it.';
    say('Saved.', 'ok');
  })();
});

$('remove').addEventListener('click', () => {
  void (async () => {
    await clearLlm();
    key.value = '';
    key.placeholder = 'Paste your key';
    say('Key removed.', 'ok');
  })();
});
