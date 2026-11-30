import { describe, expect, it } from 'vitest';
import { emojiBullets } from '../../src/rules/index.js';
import { applyFixes, passages, run } from './harness.js';

const valid = [
  // a single emoji in a post
  'Great news 🎉 the build finally passed after three days.',
  // one emoji-led line
  '🎉 We hit 1,000 subscribers today. Thank you all.',
  // chat-style messages: emoji starts are scattered, not a list
  '😂 that was great\nyeah it really was\n🙃 sure, if you say so\nsee you tomorrow',
  // emoji in the middle of list items
  '- Coffee ☕ is ready\n- Bread 🥖 is in the oven\n- Jam 🍓 is on the table',
  // two emoji bullets are not a pattern
  '- ✅ Tests pass\n- ✅ Docs updated\n- Release notes still missing',
  // ©, ® and ™ in their text form are not emoji
  '© 2024 Acme Ltd\n® Acme is a registered mark\n™ Roadrunner is a trademark',
  // emoji inside code are ignored
  '```\n🚀 deploy\n✨ lint\n🐛 fix\n```\n\nThose are our commit prefixes.',
  // a casual note with a couple of trailing emoji
  'see you at 6 😊\nbring the cards\ndon’t be late 🙏\nwe start at 6:15 sharp',
  // numbered steps without emoji
  '1. Plan the route\n2. Pack the tent\n3. Check the weather',
];

const invalid: [string, string[]][] = [
  ['- ✅ Fast\n- ✅ Cheap\n- ✅ Simple', ['✅', '✅', '✅']],
  ['## 🚀 Install\n\nRun it.\n\n## ✨ Features\n\nMany.\n\n## 🤝 Contributing\n\nYes.', ['🚀', '✨', '🤝']],
  ['☕ Fresh coffee\n🥐 Warm pastries\n🍰 Cakes to go', ['☕', '🥐', '🍰']],
  ['☕ Fresh coffee\n\n🥐 Warm pastries\n\n🍰 Cakes to go', ['☕', '🥐', '🍰']],
  ['- 👩‍💻 Code\n- 👨‍👩‍👧 Family\n- 🏳️‍🌈 Pride', ['👩‍💻', '👨‍👩‍👧', '🏳️‍🌈']],
  ['- 👍🏽 Easy setup\n- 👍🏽 Fair price\n- 👍🏽 Kind support', ['👍🏽', '👍🏽', '👍🏽']],
  ['- 🇫🇷 French\n- 🇮🇹 Italian\n- 🇪🇸 Spanish', ['🇫🇷', '🇮🇹', '🇪🇸']],
  ['1️⃣ Plan it\n2️⃣ Build it\n3️⃣ Ship it', ['1️⃣', '2️⃣', '3️⃣']],
  ['- **🔥 Hot deals** today\n- **💸 Big savings** now\n- **🎁 Free gifts** too', ['🔥', '💸', '🎁']],
  ['✔️ Fast\n✔️ Safe\n✔️ Simple', ['✔️', '✔️', '✔️']],
];

describe('emoji-bullets', () => {
  it.each(valid)('passes: %s', (text) => {
    expect(run(emojiBullets, text)).toEqual([]);
  });

  it.each(invalid)('flags: %s', (text, expected) => {
    expect(passages(emojiBullets, text)).toEqual(expected);
  });

  it('flags emoji at the end of most lines of a post, one finding per line', () => {
    const text = 'Big news today 🎉\nWe shipped the app 🚀\nThanks to the whole team 🙌\nMore soon, stay tuned 👀';
    const reports = run(emojiBullets, text);
    expect(reports).toHaveLength(4);
    expect(reports[0]?.message).toContain('4 of 4 lines end with an emoji');
    expect(passages(emojiBullets, text)).toEqual(['🎉', '🚀', '🙌', '👀']);
  });

  it('fix removes flagged end-of-line decoration and keeps closing punctuation', () => {
    const text = 'Big news today 🎉\nWe shipped the app 🚀🚀!\nThanks to the whole team. 🙌\nMore soon 👀 .';
    expect(applyFixes(text, run(emojiBullets, text))).toBe('Big news today\nWe shipped the app!\nThanks to the whole team.\nMore soon.');
  });

  it('leaves a single end-of-line emoji in a post whose bullets are emoji: it is not flagged, so not fixed', () => {
    // The README's demo post: three emoji-led lines and one "Let's dive in. 👇".
    const text =
      "After 10 years in sales, here's what I learned.\n\nLet's dive in. 👇\n\n🚀 Listen more than you talk\n💡 Follow up within 24 hours\n🤝 Treat every no as a not yet\n\nThat is all.";
    expect(passages(emojiBullets, text)).toEqual(['🚀', '💡', '🤝']);
    expect(applyFixes(text, run(emojiBullets, text))).toContain("Let's dive in. 👇");
  });

  it('fix strips the leading emoji and the space after it', () => {
    const text = '- ✅ Fast\n- ✅ Cheap\n- ✅ Simple';
    expect(applyFixes(text, run(emojiBullets, text))).toBe('- Fast\n- Cheap\n- Simple');
  });

  it('fix removes the variation selector and ZWJ parts too', () => {
    const text = '✔️ Fast\n👩‍💻 Coded\n🏳️‍🌈 Proud';
    expect(applyFixes(text, run(emojiBullets, text))).toBe('Fast\nCoded\nProud');
  });

  it('fix keeps headings and bold markers', () => {
    const text = '## 🚀 Install\n\n## ✨ Use\n\n- **🔥 Hot** deal';
    expect(applyFixes(text, run(emojiBullets, text))).toBe('## Install\n\n## Use\n\n- **Hot** deal');
  });

  it('respects options', () => {
    expect(run(emojiBullets, '- ✅ Fast\n- ✅ Cheap\n- ✅ Simple', { minLeading: 4 })).toEqual([]);
  });
});
