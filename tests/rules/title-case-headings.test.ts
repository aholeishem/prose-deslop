import { describe, expect, it } from 'vitest';
import { titleCaseHeadings } from '../../src/rules/index.js';
import { headingStyle } from '../../src/rules/title-case-headings.js';
import { run } from './harness.js';

const valid = [
  // sentence case headings in a tutorial
  '# Getting started with the app\n\nText.\n\n## Install the command line tool\n\nText.\n\n## Write your first rule\n\nText.',
  // only two headings can be judged
  '# Getting Started With The App\n\nText.\n\n## Key Features And Benefits\n\nText.',
  // acronyms and names are capitalised in any style
  '# Set up the API key\n\nText.\n\n## Deploy to AWS with GitHub Actions\n\nText.\n\n## Monitor the CPU and RAM\n\nText.',
  // proper nouns used in the body
  '# A week in New York\n\nWe flew to New York with Air France.\n\n## Eating near Central Park\n\nText.\n\n## Flying home with Air France\n\nText.',
  // one-word and two-word headings say nothing
  '# Introduction\n\nText.\n\n## Setup\n\nText.\n\n## Usage\n\nText.\n\n## License\n\nText.',
  // a news piece with mostly sentence case
  '# Storm cuts power to 40,000 homes\n\nText.\n\n## What the Utility Said\n\nText.\n\n## How long repairs will take\n\nText.\n\n## Where to find shelters\n\nText.',
  // a subtitle after a colon starts with a capital in sentence case
  '# Part one: What we learned\n\nText.\n\n## Part two: Where we failed\n\nText.\n\n## Part three: What comes next\n\nText.',
  // a recipe with dates and numbers
  '# Bread for 4 people\n\nText.\n\n## Mix the dough on Monday\n\nText.\n\n## Bake at 220 degrees\n\nText.',
  // no headings at all
  'Just a paragraph of text with no headings in it at all.',
];

const invalid: [string, string][] = [
  [
    '# Getting Started With The App\n\nText.\n\n## Key Features And Benefits\n\nText.\n\n## Frequently Asked Questions\n\nText.',
    '3 of 3 headings in Title Case',
  ],
  [
    '# From Our Family to Your Table\n\nText.\n\n## Fresh Bread Every Morning\n\nText.\n\n## Visit Our Bakery Today\n\nText.',
    '3 of 3 headings in Title Case',
  ],
  [
    '## Why Sleep Matters\n\nText.\n\n## How Much Sleep You Need\n\nText.\n\n## Simple Habits That Help\n\nText.\n\n## Final thoughts on rest\n\nText.',
    '3 of 4 headings in Title Case',
  ],
  [
    '# The Future Of Remote Work\n\nText.\n\n## Building Strong Team Culture\n\nText.\n\n## Tools That Make It Work\n\nText.',
    '3 of 3 headings in Title Case',
  ],
  [
    '### Step One: Define The Problem\n\nText.\n\n### Step Two: Gather Real Data\n\nText.\n\n### Step Three: Test Your Ideas\n\nText.',
    '3 of 3 headings in Title Case',
  ],
  [
    '# **Why Open Source Matters**\n\nText.\n\n## **Getting Involved Today**\n\nText.\n\n## **Making Your First Contribution**\n\nText.',
    '3 of 3 headings in Title Case',
  ],
  [
    '# Key Takeaways From The Conference\n\nText.\n\n## Lessons For Product Teams\n\nText.\n\n## What We Will Try Next\n\nText.',
    '3 of 3 headings in Title Case',
  ],
  [
    '# Our Story\n\nText.\n\n## Meet The Team Behind It\n\nText.\n\n## Our Values And Mission\n\nText.\n\n## Join Our Growing Community\n\nText.',
    '3 of 3 headings in Title Case',
  ],
];

describe('title-case-headings', () => {
  it('is off by default', () => {
    expect(titleCaseHeadings.meta.defaultSeverity).toBe('off');
  });

  it.each(valid)('passes case %#', (text) => {
    expect(run(titleCaseHeadings, text)).toEqual([]);
  });

  it.each(invalid)('flags: %s', (text, summary) => {
    const reports = run(titleCaseHeadings, text);
    expect(reports).toHaveLength(1);
    expect(reports[0]?.summary).toBe(summary);
  });

  it('classifies single headings', () => {
    expect(headingStyle('Getting Started With the App')).toBe('title');
    expect(headingStyle('Getting started with the app')).toBe('sentence');
    expect(headingStyle('Setup')).toBe('unknown');
    expect(headingStyle('Using the API in NASA projects')).toBe('unknown');
  });

  it('respects options', () => {
    const text = invalid[0]![0];
    expect(run(titleCaseHeadings, text, { minHeadings: 4 })).toEqual([]);
  });
});
