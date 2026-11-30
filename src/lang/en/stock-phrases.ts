/**
 * English data for the stock-phrases rule.
 *
 * `pattern` uses phraseRegExp syntax: a regular expression where a space
 * means any whitespace and a straight apostrophe also matches a curly one.
 * Do not put spaces or apostrophes inside character classes.
 * `key` is the stable name users put in `allow`; it covers every inflection.
 */
export interface PhraseEntry {
  key: string;
  pattern: string;
  /** Text a chatbot leaves behind when its answer is pasted as is. */
  residue?: boolean;
}

const WORD = '[\\p{L}-]+';

/**
 * Multi-word clichés. Always flagged. An entry stays here only while it fires
 * on almost no human writing in the eval corpus; ones that people plainly use
 * too ("it's important to note", "treasure trove") are in WEAK_WORDS instead.
 */
export const PHRASES: readonly PhraseEntry[] = [
  {
    key: "in today's fast-paced world",
    pattern:
      "in today's (?:fast-paced|ever-evolving|ever-changing|rapidly (?:evolving|changing)|digital|modern|interconnected|hyper-connected|competitive|dynamic) (?:world|landscape|age|era|environment|marketplace|market|business landscape)",
  },
  { key: "in today's landscape", pattern: "in today's landscape" },
  {
    key: 'in the fast-paced world of',
    pattern: 'in the (?:fast-paced|ever-evolving|ever-changing|dynamic) (?:world|landscape|realm) of',
  },
  {
    key: 'ever-evolving landscape',
    pattern: 'ever(?:-| )(?:evolving|changing|shifting) (?:landscape|world|realm|field|industry|space)',
  },
  { key: "let's dive in", pattern: "(?:let's|let us) dive (?:right in|in|into|deeper)" },
  { key: "let's delve", pattern: "(?:let's|let us) delve(?: into| deeper)?" },
  { key: "let's unpack", pattern: "(?:let's|let us) unpack" },
  { key: 'dive deep into', pattern: '(?:div(?:e|es|ed|ing)|dove) deep(?:er)? into' },
  {
    key: 'dive into the world of',
    pattern: '(?:dive|dives|diving|step|steps|stepping|delve|delves|delving) into the (?:fascinating |exciting |wonderful )?(?:world|realm) of',
  },
  {
    key: 'unlock the power of',
    pattern: 'unlock(?:s|ed|ing)? the (?:full |true |real )?(?:power|potential) of',
  },
  {
    key: 'unleash the power of',
    pattern: 'unleash(?:es|ed|ing)? the (?:full |true |real )?(?:power|potential) of',
  },
  {
    key: 'harness the power of',
    pattern: 'harness(?:es|ed|ing)? the (?:full |true |real )?(?:power|potential) of',
  },
  {
    key: 'unlock your potential',
    pattern: '(?:unlock|unleash)(?:s|es|ed|ing)? (?:your|their|its|our) (?:full |true )?potential',
  },
  { key: 'unlock the secrets of', pattern: 'unlock(?:s|ed|ing)? the secrets? (?:of|to)' },
  {
    key: 'navigate the complexities of',
    pattern: 'navigat(?:e|es|ed|ing) the (?:complexities|intricacies|nuances|labyrinth|maze) of',
  },
  { key: 'rich tapestry', pattern: '(?:rich|vibrant|intricate) tapestr(?:y|ies)' },
  { key: 'look no further', pattern: 'look no further' },
  {
    key: 'embark on a journey',
    pattern: `embark(?:s|ed|ing)? (?:on|upon) (?:a|an|this|that|your|our|their) (?:${WORD} )?(?:journey|adventure|quest)`,
  },
  { key: 'revolutionize the way', pattern: 'revolutioni[sz](?:e|es|ed|ing) the way' },
  {
    key: "whether you're a beginner or an expert",
    pattern: `whether you(?:'re| are) an? ${WORD}(?: ${WORD})? or (?:an? |just )${WORD}(?: ${WORD})?`,
  },
  {
    key: "in this article, we'll explore",
    pattern:
      "in this (?:article|post|blog post|guide|piece|essay),? (?:we'll|we will|I'll|I will) (?:explore|dive into|delve into|unpack|uncover|take a deep dive)",
  },
  { key: 'seamlessly integrate', pattern: 'seamless(?:ly)? integrat(?:e|es|ed|ing|ion|ions)' },
  // Not "elevate your legs", which is first-aid advice.
  { key: 'elevate your', pattern: 'elevat(?:e|es|ing) your(?! (?:legs?|feet|foot|arms?|head|knees?|ankles?|hands?))' },
  { key: 'supercharge your', pattern: 'supercharg(?:e|es|ing) your' },
  { key: 'let that sink in', pattern: 'let that sink in' },
  { key: 'buckle up', pattern: 'buckle up' },
  {
    key: 'take it to the next level',
    pattern: `tak(?:e|es|ing) (?:it|this|that|your|their|our|its) (?:${WORD} )?(?:${WORD} )?to the next level`,
  },
  { key: 'nestled in the heart of', pattern: 'nestled (?:in|within) the heart of' },
  {
    key: 'a symphony of',
    pattern: 'a symphony of (?:flavou?rs|colou?rs|sounds|scents|textures|aromas|emotions)',
  },
  { key: 'intricate dance', pattern: '(?:an|the) intricate dance (?:of|between)' },
  {
    key: 'beacon of hope',
    pattern: '(?:a|an) (?:shining )?beacon of (?:hope|light|innovation|excellence|progress)',
  },
  { key: 'stay ahead of the curve', pattern: 'stay(?:s|ed|ing)? ahead of the curve' },
  { key: 'foster a sense of', pattern: 'foster(?:s|ed|ing)? a sense of' },
  { key: "here's the kicker", pattern: "here's the kicker" },
  { key: 'imagine a world where', pattern: 'imagine a world where' },
  { key: 'unwavering commitment', pattern: 'unwavering (?:commitment|dedication)' },
  { key: 'a world of possibilities', pattern: '(?:a|the) world of possibilities' },
  { key: 'the possibilities are endless', pattern: 'the possibilities are (?:endless|limitless)' },
  { key: 'meticulously crafted', pattern: 'meticulously (?:crafted|curated|designed)' },
  { key: 'in an ever-changing world', pattern: 'in an ever(?:-| )(?:changing|evolving) world' },
  { key: 'paradigm shift', pattern: 'paradigm shifts?' },
  { key: 'a deep dive into', pattern: "(?:let's take|we'll take|take) a deep dive into" },
  { key: 'your ultimate guide to', pattern: 'your ultimate guide to' },
  { key: 'navigating the digital landscape', pattern: 'navigat(?:e|es|ed|ing) the digital (?:landscape|world|age)' },
  { key: 'stands as a testament', pattern: 'stand(?:s|ing)? as a (?:true |enduring )?testament' },

  // Chatbot residue: text that only appears when a model's reply is pasted unedited.
  { key: 'as an AI language model', pattern: 'as an AI(?: language model| model| assistant| chatbot)', residue: true },
  { key: 'as a large language model', pattern: 'as a (?:large )?language model', residue: true },
  {
    key: 'as of my last knowledge update',
    pattern: 'as of my (?:last |latest )?(?:knowledge |training )?(?:update|cutoff|cut-off)',
    residue: true,
  },
  { key: 'my knowledge cutoff', pattern: 'my (?:knowledge|training)(?: data)? cut(?:-)?off', residue: true },
  {
    key: "I don't have personal opinions",
    pattern: "I (?:don't|do not) have personal (?:opinions|feelings|experiences|beliefs|preferences|emotions)",
    residue: true,
  },
  {
    key: "I'm an AI",
    pattern: "I(?:'m| am) (?:just |only )?an AI(?: language model| model| assistant|(?=[,.!]))",
    residue: true,
  },
  {
    key: "I don't have real-time access",
    pattern: "I (?:don't|do not) have (?:real-time access|access to real-time (?:information|data))",
    residue: true,
  },
  {
    key: 'I cannot fulfill this request',
    pattern: "I (?:cannot|can't|am unable to) (?:fulfill|comply with) (?:this|that|your) request",
    residue: true,
  },
  { key: 'regenerate response', pattern: 'regenerate response', residue: true },
];

/** Single words that are rare in ordinary human writing. Always flagged. */
export const STRONG_WORDS: readonly PhraseEntry[] = [
  { key: 'tapestry', pattern: 'tapestr(?:y|ies)' },
  { key: 'ever-evolving', pattern: 'ever(?:-| )evolving' },
  { key: 'synergy', pattern: 'synerg(?:y|ies|istic|i[sz]e|i[sz]es|i[sz]ed|i[sz]ing)' },
];

const FOSTER_LITERAL = '(?! (?:care|parents?|homes?|child|children|kids?|famil(?:y|ies)|mothers?|fathers?|dogs?|cats?|pets?))';

const FIGURATIVE_LANDSCAPE =
  '(?:digital|business|competitive|marketing|tech|technology|technological|regulatory|political|media|cultural|educational|financial|economic|healthcare|evolving|changing|shifting|current|modern|global|startup|security|threat|content|investment|retail|corporate|job|employment|professional|online|AI|software|industry|SEO) landscape';

/**
 * Words and phrases that are normal on their own but pile up in machine text.
 * Flagged only above a density threshold.
 */
export const WEAK_WORDS: readonly PhraseEntry[] = [
  // Moved here from the always-flagged lists: each turned up in pre-2022 human
  // writing in the eval corpus (essays, news, reviews), used in the plain way.
  {
    key: "it's important to note",
    pattern:
      "it(?:'s| is) (?:important|crucial|essential|vital) to (?:note|remember|recognize|recognise|keep in mind)(?: that)?",
  },
  { key: "it's worth noting", pattern: "it(?:'s| is) worth (?:noting|mentioning|highlighting|pointing out)(?: that)?" },
  { key: 'game-changer', pattern: 'game(?:-| )chang(?:er|ers|ing)' },
  { key: 'a testament to', pattern: '(?:a|an|the) (?:true |enduring |lasting |living |powerful )?testament to' },
  { key: 'without further ado', pattern: 'without further ado' },
  { key: 'treasure trove', pattern: 'treasure troves?' },
  { key: 'delve', pattern: 'delv(?:e|es|ed|ing)' },
  { key: 'multifaceted', pattern: 'multi-?faceted' },
  // "pivotal role" and "in the realm of" are covered by "pivotal" and "realm" below.

  { key: 'leverage', pattern: 'leverag(?:e|es|ed|ing)' },
  { key: 'robust', pattern: 'robust(?:ly|ness)?' },
  { key: 'seamless', pattern: 'seamless(?:ly)?' },
  { key: 'pivotal', pattern: 'pivotal' },
  { key: 'crucial', pattern: 'crucial(?:ly)?' },
  { key: 'holistic', pattern: 'holistic(?:ally)?' },
  { key: 'transformative', pattern: 'transformative' },
  { key: 'groundbreaking', pattern: 'ground-?breaking' },
  { key: 'vibrant', pattern: 'vibrant' },
  { key: 'meticulous', pattern: 'meticulous(?:ly)?' },
  { key: 'showcase', pattern: 'showcas(?:e|es|ed|ing)' },
  { key: 'foster', pattern: `foster(?:s|ed|ing)?${FOSTER_LITERAL}` },
  // "elevated" is left out: it is the normal word in medicine ("elevated blood pressure").
  { key: 'elevate', pattern: 'elevat(?:e|es|ing)' },
  { key: 'empower', pattern: 'empower(?:s|ed|ing|ment)?' },
  { key: 'streamline', pattern: 'streamlin(?:e|es|ed|ing)' },
  { key: 'utilize', pattern: 'utili[sz](?:e|es|ed|ing|ation)' },
  { key: 'comprehensive', pattern: 'comprehensive(?:ly)?' },
  { key: 'nuanced', pattern: 'nuanced' },
  { key: 'moreover', pattern: 'moreover' },
  { key: 'furthermore', pattern: 'furthermore' },
  { key: 'additionally', pattern: 'additionally' },
  { key: 'landscape', pattern: FIGURATIVE_LANDSCAPE },
  { key: 'cutting-edge', pattern: 'cutting(?:-| )edge' },
  { key: 'innovative', pattern: 'innovative' },
  { key: 'intricate', pattern: 'intricate(?:ly)?' },
  { key: 'paramount', pattern: 'paramount' },
  { key: 'invaluable', pattern: 'invaluable' },
  { key: 'unparalleled', pattern: 'unparalleled' },
  { key: 'embark', pattern: 'embark(?:s|ed|ing)?' },
  { key: 'realm', pattern: 'realms?' },
  { key: 'underscore', pattern: 'underscor(?:es|ed|ing)' },
  { key: 'facilitate', pattern: 'facilitat(?:e|es|ed|ing)' },
  { key: 'endeavor', pattern: 'endeavou?rs?' },
  { key: 'harness', pattern: 'harness(?:es|ed|ing)?' },
  { key: 'resonate', pattern: 'resonat(?:e|es|ed|ing)' },
  { key: 'captivating', pattern: 'captivating' },
  { key: 'bustling', pattern: 'bustling' },
  { key: 'insightful', pattern: 'insightful' },
  { key: 'noteworthy', pattern: 'noteworthy' },
  { key: 'commendable', pattern: 'commendable' },
];
