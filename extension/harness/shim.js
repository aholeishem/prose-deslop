// A chrome.storage.local stand-in for the local harness, backed by
// localStorage so it survives reloads and is shared between harness tabs on
// the same origin (the popup page and a chat page see the same switch).
// Only the harness loads this; the real extension uses chrome.storage.
(() => {
  const PREFIX = 'chrome.storage.local:';
  const listeners = new Set();

  const readAll = () => {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PREFIX)) out[k.slice(PREFIX.length)] = JSON.parse(localStorage.getItem(k));
    }
    return out;
  };

  const emit = (changes) => {
    for (const fn of listeners) fn(changes, 'local');
  };

  const local = {
    async get(keys) {
      const all = readAll();
      if (keys == null) return all;
      const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
      const out = {};
      for (const k of list) {
        if (k in all) out[k] = all[k];
        else if (keys && typeof keys === 'object' && !Array.isArray(keys)) out[k] = keys[k];
      }
      return out;
    },
    async set(items) {
      const changes = {};
      for (const [k, v] of Object.entries(items)) {
        const raw = localStorage.getItem(PREFIX + k);
        changes[k] = { oldValue: raw == null ? undefined : JSON.parse(raw), newValue: v };
        localStorage.setItem(PREFIX + k, JSON.stringify(v));
      }
      emit(changes);
    },
    async remove(keys) {
      const changes = {};
      for (const k of typeof keys === 'string' ? [keys] : keys) {
        const raw = localStorage.getItem(PREFIX + k);
        if (raw != null) changes[k] = { oldValue: JSON.parse(raw) };
        localStorage.removeItem(PREFIX + k);
      }
      emit(changes);
    },
    async clear() {
      const all = readAll();
      for (const k of Object.keys(all)) localStorage.removeItem(PREFIX + k);
      emit(Object.fromEntries(Object.entries(all).map(([k, v]) => [k, { oldValue: v }])));
    },
  };

  // Changes made in another harness tab arrive as storage events.
  window.addEventListener('storage', (e) => {
    if (!e.key || !e.key.startsWith(PREFIX)) return;
    const k = e.key.slice(PREFIX.length);
    emit({
      [k]: {
        oldValue: e.oldValue == null ? undefined : JSON.parse(e.oldValue),
        newValue: e.newValue == null ? undefined : JSON.parse(e.newValue),
      },
    });
  });

  const site = new URLSearchParams(location.search).get('site');
  const chromeShim = (window.chrome = window.chrome || {});
  chromeShim.storage = { local, onChanged: { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn) } };
  // The background worker's rewrite API, faked: a few fixed edits, given back
  // as replacements against the text the way the real API answers.
  const FAKE_EDITS = [
    [/It's not just a trend — it's a revolution\./g, 'It is catching on fast.'],
    [/ — it's about how you work/g, ': how you work matters more'],
    [/Ultimately, the best/g, 'The best'],
    [/ — truly anywhere/g, ''],
  ];
  chromeShim.runtime = {
    id: 'harness',
    async sendMessage(message) {
      await new Promise((r) => setTimeout(r, 400));
      if (new URLSearchParams(location.search).get('api') === 'down') {
        return { ok: false, message: "Couldn't reach the rewrite service." };
      }
      const text = message.text;
      const replacements = [];
      for (const [re, to] of FAKE_EDITS) {
        for (const m of text.matchAll(re)) replacements.push({ start: m.index, end: m.index + m[0].length, text: to });
      }
      replacements.sort((a, b) => a.start - b.start);
      let out = '';
      let pos = 0;
      for (const r of replacements) {
        out += text.slice(pos, r.start) + r.text;
        pos = r.end;
      }
      out += text.slice(pos);
      return {
        ok: true,
        result: { text: out, replacements, before: { score: 0, band: 'clean' }, after: { score: 0, band: 'clean' }, rewritten: replacements.length, kept: 0 },
      };
    },
  };

  // For the popup page: pretend the active tab is the chosen chat site.
  chromeShim.tabs = {
    async query() {
      return site ? [{ url: `https://${site}/` }] : [{}];
    },
  };
})();
