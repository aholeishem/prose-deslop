/**
 * English data for the vague-abstractions rule.
 *
 * Abstract nouns that chatbot prose stacks without anything concrete beside
 * them. Each entry lists the forms to match, singular first. Words that are
 * abstract but carry a specific meaning in most human prose ("price",
 * "evidence", "law") are left out on purpose.
 */
export const ABSTRACT_NOUNS: readonly string[] = [
  'innovation', 'innovations', 'transformation', 'transformations', 'empowerment', 'excellence', 'journey', 'journeys',
  'landscape', 'landscapes', 'potential', 'growth', 'success', 'impact', 'impacts', 'value', 'values', 'solution', 'solutions',
  'resilience', 'wellbeing', 'well-being', 'wellness', 'clarity', 'purpose', 'connection', 'connections', 'community',
  'communities', 'collaboration', 'engagement', 'experience', 'experiences', 'opportunity', 'opportunities',
  'possibility', 'possibilities', 'insight', 'insights', 'vision', 'mindset', 'mindsets', 'passion', 'commitment',
  'efficiency', 'productivity', 'creativity', 'curiosity', 'sustainability', 'progress', 'ecosystem', 'ecosystems',
  'synergy', 'synergies', 'alignment', 'inclusion', 'inclusivity', 'balance', 'harmony', 'authenticity', 'integrity',
  'trust', 'confidence', 'capability', 'capabilities', 'competency', 'competencies', 'flexibility', 'adaptability',
  'agility', 'leadership', 'outcome', 'outcomes', 'performance', 'achievement', 'achievements', 'fulfillment',
  'fulfilment', 'meaning', 'wisdom', 'awareness', 'perspective', 'perspectives', 'mindfulness', 'realm', 'tapestry',
  'framework', 'frameworks', 'empathy', 'strategy', 'strategies', 'resource', 'resources',
  'connectivity', 'accessibility', 'accountability', 'transparency', 'reliability', 'scalability', 'versatility',
  'innovativeness', 'craftsmanship', 'dedication', 'determination', 'motivation', 'inspiration',
  'flourishing', 'prosperity', 'enrichment', 'discovery', 'exploration', 'evolution', 'momentum', 'mastery',
  'understanding', 'knowledge', 'ambition', 'ambitions', 'aspiration', 'aspirations', 'excitement', 'freedom',
  'peace', 'joy', 'belonging',
];

/** Adjectives that add the same fog. They count toward the stack, but a sentence also needs abstract nouns. */
export const VAGUE_ADJECTIVES: readonly string[] = [
  'empowering', 'meaningful', 'transformative', 'holistic', 'innovative', 'seamless', 'impactful', 'sustainable',
  'dynamic', 'vibrant', 'profound', 'genuine', 'authentic', 'intentional', 'collaborative', 'strategic', 'lasting',
];

/** Function words, left out when measuring how much of a sentence is abstraction. */
export const FUNCTION_WORDS: readonly string[] = [
  'a', 'an', 'the', 'and', 'or', 'but', 'nor', 'so', 'yet', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'with', 'from',
  'into', 'onto', 'through', 'across', 'about', 'over', 'under', 'between', 'among', 'within', 'without', 'beyond',
  'as', 'than', 'that', 'this', 'these', 'those', 'which', 'who', 'whom', 'whose', 'what', 'where', 'when', 'how',
  'why', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'am', 'it', 'its', "it's", 'we', 'our', 'us', 'you',
  'your', 'they', 'their', 'them', 'he', 'his', 'him', 'she', 'her', 'i', 'my', 'me', 'not', 'no', 'can', 'could',
  'will', 'would', 'should', 'may', 'might', 'must', 'do', 'does', 'did', 'has', 'have', 'had', 'more', 'most',
  'every', 'each', 'all', 'any', 'some', 'both', 'also', 'just', 'only', 'very', 'even', 'while', 'if', 'because',
  'where', 'there', 'here', 'whether', 'such', 'own', 'one',
];
