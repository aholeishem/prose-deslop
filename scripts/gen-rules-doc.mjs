#!/usr/bin/env node
// Writes docs/rules.md from the built rule registry, so the reference cannot drift from the code.
//
//   npm run docs:rules                       build, then rewrite docs/rules.md
//   node scripts/gen-rules-doc.mjs           rewrite docs/rules.md from dist/
//   node scripts/gen-rules-doc.mjs --check   exit 1 when docs/rules.md is out of date
//
// Everything about a rule comes from its `meta`. The only hand-written parts are
// below: what each option means, and one example that is flagged and one that
// passes. tests/docs/rules-doc.test.ts checks both against the rules themselves.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** What each option does, by rule id and option name. Every option in `defaultOptions` needs an entry. */
export const OPTION_DOCS = {
  'stock-phrases': {
    ban: 'Extra phrases to always flag, matched as literal text.',
    allow: 'Entry names or exact matched texts never to flag, such as `game-changer`.',
    weakMinCount: 'Weaker buzzwords are reported only when there are at least this many of them...',
    weakPer100Words: '...and at least this many per 100 words.',
  },
  'filler-openers': {},
  'contrast-construction': {
    maxPer500Words: 'Contrast framings allowed per 500 words before they are reported. At least one is always allowed.',
  },
  'em-dash-density': {
    minCount: 'Never report fewer em dashes than this, however short the text.',
    maxPer1000Words: 'Report when there are more em dashes than this per 1,000 words.',
  },
  'hedging-stacks': {},
  'filler-closers': {
    summaryOpeners: 'Also flag "In conclusion," and similar words at the start of the last paragraph.',
  },
  'empty-intensifiers': {
    maxPer1000Words: 'Report the density when there are more intensifiers than this per 1,000 words.',
    minCount: 'Never report a density finding for fewer intensifiers than this.',
    praisePairs: 'Also report each praise word propped up by an intensifier, such as "truly remarkable".',
  },
  'excessive-bold': {
    maxPer1000Words: 'Report when bold spans outside headings are above this many per 1,000 words...',
    minCount: '...and there are at least this many of them.',
    maxPerParagraph: 'Report a paragraph with more bold phrases (two words or more) than this. Single bold words do not count here.',
    minLeadIns: 'Report when this many list items or paragraphs, or more, open with a bold label.',
  },
  'emoji-bullets': {
    minLeading: 'Report when at least this many list items, headings or lines in a row start with an emoji.',
    minTrailing: 'Report emoji at the end of lines when at least this many lines end with one...',
    trailingShare: '...and those lines are at least this share of all lines.',
  },
  'hashtag-stacking': {
    minRun: 'Report this many hashtags in a row, or more.',
  },
  'title-case-headings': {
    minHeadings: 'Judge only documents with at least this many headings that can be judged.',
    maxShare: 'Report when more than this share of those headings are in Title Case.',
  },
  'rule-of-three': {
    maxItemWords: 'Longest list item, in words, that still counts as a short item.',
    maxFragmentWords: 'Longest sentence, in words, that counts as a fragment in a run like "Plan. Track. Deliver."',
    minCount: 'Never report fewer lists of three than this.',
    maxPer1000Words: 'Report when there are more lists of three than this per 1,000 words.',
  },
  'repetitive-openers': {
    minRepeats: 'How many sentences must share an opening before it is reported.',
    maxGap: 'How many other sentences may sit between two that share an opening.',
    maxShortParagraphWords: 'A paragraph up to this many words is short, so a run can continue into the next one.',
  },
  'uniform-sentence-length': {
    windowSentences: 'How many sentences in a row are judged together.',
    minVariation: 'Report when the spread of sentence lengths (standard deviation divided by the mean) is below this.',
    minMeanWords: 'Ignore stretches whose average sentence is shorter than this many words.',
  },
  'vague-abstractions': {
    minNouns: 'Abstract nouns a sentence needs before it can count as vague.',
    minStack: 'Abstract nouns plus vague adjectives a sentence needs.',
    minShare: 'Share of the sentence\'s content words that must be abstractions.',
    minCount: 'Never report fewer vague sentences than this.',
    maxPer1000Words: 'Report when there are more vague sentences than this per 1,000 words.',
  },
};

/**
 * One text the rule flags and one it passes, checked by the docs test with the
 * rule's default options. Rules with a minimum length are tested on these
 * excerpts directly; the doc says how long a real text has to be.
 */
export const EXAMPLES = {
  'stock-phrases': {
    flagged: "In today's fast-paced world, every team needs a plan.",
    passes: 'Every team needs a plan, and ours fits on one page.',
  },
  'filler-openers': {
    flagged: 'Great question! The short answer is yes.',
    passes: 'The short answer is yes.',
  },
  'contrast-construction': {
    flagged: "It's not a tool, it's a mindset. Success isn't a destination, it's a journey.",
    passes: "It's not a tool, it's a mindset.",
  },
  'em-dash-density': {
    flagged: 'We shipped — finally — on Friday. The fix — a one-liner — took a week.',
    passes: 'We shipped on Friday, finally. The fix (a one-liner) took a week.',
  },
  'hedging-stacks': {
    flagged: 'This may potentially reduce costs.',
    passes: 'This may reduce costs.',
  },
  'filler-closers': {
    flagged: "Here is the plan for the week.\n\nLet me know if you'd like me to adjust the tone.",
    passes: 'Here is the plan for the week.\n\nLet me know if you have any questions.',
  },
  'empty-intensifiers': {
    flagged: 'It was a truly remarkable, incredibly moving and deeply inspiring evening.',
    passes: 'It was a moving evening, and I stayed until the end.',
  },
  'excessive-bold': {
    flagged: '- **Speed:** builds in seconds\n- **Safety:** no network calls\n- **Scale:** any repo size',
    passes: 'Read **one** section before you start: the config section.',
  },
  'emoji-bullets': {
    flagged: '🚀 Ship fast\n💡 Learn faster\n🤝 Stay kind',
    passes: 'We shipped on Friday 🎉',
  },
  'hashtag-stacking': {
    flagged: 'Notes from the meetup.\n\n#Sales #Leadership #Growth #Mindset',
    passes: 'Notes from the meetup. #Sales',
  },
  'title-case-headings': {
    flagged: '# Getting Started With The Tool\n\n## Why It Matters For Teams\n\n## How To Install It Today',
    passes: '# Getting started with the tool\n\n## Why it matters for teams\n\n## How to install it today',
  },
  'rule-of-three': {
    flagged: 'Fast, simple, and reliable. Plan. Track. Deliver. Clear goals, honest feedback, and steady habits.',
    passes: 'Fast and reliable. We plan on Monday and ship on Friday.',
  },
  'repetitive-openers': {
    flagged: 'We plan the week on Monday. We review it on Friday. We skip meetings in between.',
    passes: 'We plan the week on Monday. On Friday the team reviews it. Meetings in between are rare.',
  },
  'uniform-sentence-length': {
    flagged:
      'The team met early on Monday to plan the week. Each person shared one goal for the next sprint. ' +
      'The manager wrote every goal on the shared board. Then the group voted on the three most urgent tasks. ' +
      'After the vote they split into two smaller groups. One group worked on the new billing page all day. ' +
      'The other group fixed old bugs in the mobile app. By Friday both groups had shipped their planned changes. ' +
      'The manager sent a short summary to the whole company. Everyone agreed that the new plan worked very well.',
    passes:
      'We met on Monday. Each person shared one goal for the sprint, and the manager wrote them all on the board ' +
      'before we voted. Billing won. By Friday it shipped, along with a handful of bug fixes nobody had planned for ' +
      'but everybody was glad to see gone.',
  },
  'vague-abstractions': {
    flagged:
      'Innovation drives growth and creates lasting impact. Our vision empowers meaningful transformation across the entire ecosystem.',
    passes: 'We cut the build from 9 minutes to 2 by caching the test fixtures.',
  },
};

/** Options shown in each rule's config snippet. Rules not listed show their first option at its default. */
export const CONFIG_OPTIONS = {
  'stock-phrases': { ban: ['synergy'], allow: ['game-changer'] },
  'contrast-construction': { maxPer500Words: 2 },
  'em-dash-density': { maxPer1000Words: 10 },
  'hashtag-stacking': { minRun: 4 },
};

/** A config snippet that sets the rule's severity and one or two options. The docs test validates each one. */
export function configExample(meta) {
  const options = Object.entries(meta.defaultOptions ?? {});
  const chosen = CONFIG_OPTIONS[meta.id] ?? Object.fromEntries(options.slice(0, 1));
  const severity = meta.defaultSeverity === 'off' ? 'warn' : meta.defaultSeverity;
  return { rules: { [meta.id]: [severity, chosen] } };
}

const SEVERITY_WORDS = { error: 'error', warn: 'warning' };

/** "On (error)", or "Off; on as a warning in `strict` and `all`". */
export function defaultText(meta) {
  if (meta.defaultSeverity === 'off') return 'Off. The `strict` and `all` presets turn it on as a warning.';
  return `On, as ${meta.defaultSeverity === 'error' ? 'an error' : 'a warning'}.`;
}

function shortDefault(meta) {
  return meta.defaultSeverity === 'off' ? 'off' : `on (${SEVERITY_WORDS[meta.defaultSeverity]})`;
}

function languagesText(languages) {
  return languages === '*' ? 'any' : languages.join(', ');
}

function capitalise(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** GitHub's heading anchor for a heading made of plain words and a code span. */
export function anchorOf(heading) {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s/g, '-');
}

function headingOf(meta) {
  return `${capitalise(meta.label)} (\`${meta.id}\`)`;
}

function fence(text) {
  return ['```text', text, '```'].join('\n');
}

function optionValue(value) {
  return `\`${JSON.stringify(value)}\``;
}

/** The whole of docs/rules.md for a list of rules. Pure, so the test can call it with the source registry. */
export function renderRulesDoc(rules) {
  const out = [];
  out.push('# Rules');
  out.push('');
  out.push(
    '<!-- Generated by scripts/gen-rules-doc.mjs from the rule registry. Do not edit by hand: run `npm run docs:rules`. -->',
  );
  out.push('');
  out.push(
    'Every rule looks for one habit that shows up far more in chatbot output than in human writing. ' +
      'A rule is on by default only if it rarely fires on human writing; the numbers are in ' +
      '[how it was tested](how-it-was-tested.md). Turn rules on, off or change their options in a ' +
      '[config file](config.md).',
  );
  out.push('');
  out.push(
    'Each finding adds to the slop score: the rule\'s weight for each flagged passage, up to 8 passages per rule, ' +
      'scaled to the length of the text.',
  );
  out.push('');
  out.push('| Rule | Id | Category | Default | Automatic fix |');
  out.push('| --- | --- | --- | --- | --- |');
  for (const { meta } of rules) {
    out.push(
      `| [${capitalise(meta.label)}](#${anchorOf(headingOf(meta))}) | \`${meta.id}\` | ${meta.category} | ${shortDefault(meta)} | ${meta.fixable ? 'yes' : 'no'} |`,
    );
  }
  out.push('');

  for (const { meta } of rules) {
    out.push(`## ${headingOf(meta)}`);
    out.push('');
    out.push(meta.description);
    out.push('');
    out.push(`Why it matters: ${meta.explanation}`);
    out.push('');
    out.push(`- Category: ${meta.category}`);
    out.push(`- Default: ${defaultText(meta)}`);
    out.push(`- Automatic fix: ${meta.fixable ? 'yes, applied by `--fix` and by "yes" in the terminal' : 'no; a model rewrite can fix it'}`);
    out.push(`- Score weight: ${meta.weight}`);
    out.push(`- Languages: ${languagesText(meta.languages)}`);
    if (meta.minWords !== undefined) out.push(`- Runs on texts of ${meta.minWords} words or more`);
    out.push('');

    const options = Object.entries(meta.defaultOptions ?? {});
    if (options.length > 0) {
      out.push('| Option | Default | What it does |');
      out.push('| --- | --- | --- |');
      const docs = OPTION_DOCS[meta.id] ?? {};
      for (const [name, value] of options) {
        out.push(`| \`${name}\` | ${optionValue(value)} | ${docs[name] ?? ''} |`);
      }
      out.push('');
      out.push('In a config file:');
      out.push('');
      out.push('```json');
      const setting = configExample(meta).rules[meta.id];
      // One line per rule setting, with a space after each comma and colon (the example values contain neither).
      const line = JSON.stringify(setting).replace(/,/g, ', ').replace(/:/g, ': ');
      out.push(`{\n  "rules": {\n    "${meta.id}": ${line}\n  }\n}`);
      out.push('```');
      out.push('');
    } else {
      out.push('This rule has no options.');
      out.push('');
    }

    const example = EXAMPLES[meta.id];
    if (example) {
      const excerpt = meta.minWords !== undefined ? ` (an excerpt: on its own it is shorter than the ${meta.minWords} words the rule needs)` : '';
      out.push(`Flagged${excerpt}:`);
      out.push('');
      out.push(fence(example.flagged));
      out.push('');
      out.push('Passes:');
      out.push('');
      out.push(fence(example.passes));
      out.push('');
    }
  }
  return `${out.join('\n').trimEnd()}\n`;
}

const ROOT = resolve(fileURLToPath(import.meta.url), '../..');
export const RULES_DOC = join(ROOT, 'docs/rules.md');

async function main(argv) {
  const { builtinRules } = await import(pathToFileURL(join(ROOT, 'dist/index.js')).href);
  const text = renderRulesDoc(builtinRules);
  if (argv.includes('--check')) {
    let current = '';
    try {
      current = readFileSync(RULES_DOC, 'utf8');
    } catch {
      // missing counts as out of date
    }
    if (current !== text) {
      console.error('docs/rules.md is out of date; run `npm run docs:rules`.');
      process.exit(1);
    }
    return;
  }
  writeFileSync(RULES_DOC, text);
  console.log(`Wrote ${RULES_DOC}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
