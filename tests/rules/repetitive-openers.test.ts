import { describe, expect, it } from 'vitest';
import { repetitiveOpeners } from '../../src/rules/index.js';
import { passages, run } from './harness.js';

const valid = [
  // first-person story: "I" alone never counts
  'I woke at six. I made coffee. I read the paper before anyone else was up, and then I went out to the shed.',
  // fiction, "The" and "A" alone never count
  'The house was old. The roof leaked. The garden had gone wild years before we bought it.',
  'A dog barked. A door slammed. A child laughed somewhere down the street, and then it was quiet again.',
  // questions laying out a problem
  'What did I get right? What did I get wrong? What would I tell someone starting out today?',
  // two in a row is fine
  'We tested it on Monday. We shipped it on Tuesday. Then the bug reports started coming in.',
  // the same opener with other sentences between them
  'Our office is in Leeds. Most of us work from home. Our clients are mostly in the north. Some are abroad. Our hours are flexible.',
  // news
  'The minister resigned on Friday. Her deputy will take over until a vote in June. Opposition parties called for an inquiry.',
  // technical doc
  'Run the installer. When it finishes, open a new terminal so the path is picked up. Check the version before you continue.',
  // separate long paragraphs do not form one run
  'They arrived late, soaked through, and in no mood to talk about the weather or anything else. My aunt put the kettle on anyway and found them dry clothes, and nobody asked where they had been since the spring.\n\nThey left early the next morning before the rest of the house was awake. The beds were made and the cups were washed, which my aunt said was the most polite thing anyone had done for her in years.\n\nThey never came back to the village, though we heard they had settled near the coast and opened a small shop that sold rope and paint.',
];

const invalid: [string, string][] = [
  ['They talk to customers. They test ideas early. They measure everything.', 'They talk to customers. They test ideas early. They measure everything.'],
  ['- Make it obvious.\n- Make it attractive.\n- Make it easy.', 'Make it obvious.\n- Make it attractive.\n- Make it easy.'],
  ['Great teams communicate. Great teams adapt. Great teams deliver.', 'Great teams communicate. Great teams adapt. Great teams deliver.'],
  [
    'Let us stay curious. Let us honour those who helped us. Let us leave the world better than we found it.',
    'Let us stay curious. Let us honour those who helped us. Let us leave the world better than we found it.',
  ],
  ['We believe in quality. We believe in community. We believe in you.', 'We believe in quality. We believe in community. We believe in you.'],
  ['Your world. Your sound. Your silence.', 'Your world. Your sound. Your silence.'],
  ['It is fast. It is simple. It is yours.', 'It is fast. It is simple. It is yours.'],
  ['Every customer matters.\n\nEvery order counts.\n\nEvery detail is checked.', 'Every customer matters.\n\nEvery order counts.\n\nEvery detail is checked.'],
];

describe('repetitive-openers', () => {
  it('is off by default', () => {
    expect(repetitiveOpeners.meta.defaultSeverity).toBe('off');
  });

  it.each(valid)('passes: %s', (text) => {
    expect(run(repetitiveOpeners, text)).toEqual([]);
  });

  it.each(invalid)('flags: %s', (text, expected) => {
    expect(passages(repetitiveOpeners, text)).toEqual([expected]);
  });

  it('reports a span for every sentence in the run', () => {
    const [report] = run(repetitiveOpeners, 'They plan. They build. They ship. They rest.');
    expect(report!.spans).toHaveLength(4);
    expect(report!.message).toBe('4 sentences close together start with "They". Vary how they open, or merge them.');
  });

  it('allows a gap when asked', () => {
    const text = 'Every room is cleaned daily. Guests love the view. Every bed has fresh linen. The staff are friendly. Every meal is cooked to order.';
    expect(run(repetitiveOpeners, text)).toEqual([]);
    expect(run(repetitiveOpeners, text, { maxGap: 1 })).toHaveLength(1);
  });

  it('needs pronoun runs to be back to back', () => {
    const text = 'He went in. The door shut. He sat down. The clock ticked. He waited.';
    expect(run(repetitiveOpeners, text, { maxGap: 1 })).toEqual([]);
  });
});
