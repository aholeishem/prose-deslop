/**
 * English data for the filler-closers rule, in phraseRegExp syntax.
 *
 * A sign-off counts only when a sentence near the end of the text starts with
 * one of SIGN_OFF_STARTS and, where the entry says so, also contains a word
 * from EDIT_CUE. The cue ties the sentence to editing the text itself, so a
 * normal ending such as "Let me know if you have any questions." or "Want me
 * to pick you up at six?" passes.
 */
export interface SignOff {
  /** Matched at the start of a sentence. */
  start: string;
  /** Whether the sentence must also contain an EDIT_CUE word. */
  cue: boolean;
  /** Whether the sentence must end in a question mark. */
  question?: boolean;
}

/** Words about reworking a draft: tone, version, shorter, tailor... */
export const EDIT_CUE =
  "(?:versions?|variants?|variations?|drafts?|tone|adjust(?:ed|ing|ments?)?|tweak(?:s|ed|ing)?|tailor(?:ed|ing)?|refine(?:d|ments?)?|shorten(?:ed)?|shorter|longer|punchier|snappier|tighten|rewrite|rephrase|revise(?:d)?|revisions?|expand|polish(?:ed)?|customi[sz]e(?:d)?|personali[sz]e(?:d)?|reformat|format(?:ted)?|alternatives?|options?|hooks?|headlines?|subject lines?|captions?|taglines?|further|wording|edits|changes|more (?:casual|formal|concise|playful|professional|persuasive|conversational|detailed|personal)|placeholders?|invent(?:ing|ed)?|angle|approach|framing|generic|fictional|illustrative|assum(?:ed|es|ing)|word count|add (?:a |an |some |more )?(?:line|sentence|paragraph|section|call to action|CTA|citations?|examples?|hashtags?|emojis?|quotes?|intro|statistics|stats)|for (?:LinkedIn|Instagram|Twitter|X|Facebook|TikTok|social media|email|a newsletter|your website))";

export const SIGN_OFFS: readonly SignOff[] = [
  // "Want me to make it shorter?" "Would you like a version for Instagram?" "Want to refine this further?"
  { start: '(?:do you |would you )?(?:want|like|prefer|need)', cue: true, question: true },
  { start: 'would you like', cue: true, question: true },
  { start: '(?:shall|should) I', cue: true, question: true },
  { start: 'how about (?:a|an|I)', cue: true, question: true },
  // "Let me know if you'd like me to adjust the tone."
  { start: '(?:just )?let me know (?:if|whether|what|how|which)', cue: true },
  { start: "(?:just )?let me know if you(?:'d| would) like me to", cue: false },
  // "Feel free to tweak it."
  {
    start:
      'feel free to (?:tweak|adjust|edit|customi[sz]e|modify|adapt|tailor|change|personali[sz]e|swap|shorten|trim|rework|mix and match)',
    cue: false,
  },
  // "I hope this helps!" Only as a whole sentence, so "I hope this helps explain the delay." passes.
  {
    start: '(?:I )?hope (?:this|that|it) helps(?: (?:you|a bit|a little|someone))?(?:, (?:and )?good luck)?[!.]*$',
    cue: false,
  },
  // "I can adjust the tone (more scientific, more casual)." "I can also add a line about benefits."
  { start: "(?:I can|I(?:'d| would) be happy to|happy to)", cue: true },
  { start: "(?:if you(?:'d| would) like|if you want|if you prefer)(?:,)? I(?:'ll| will| can| could)", cue: false },
  { start: '(?:if you|once you) (?:tell|give|send|share|let) me', cue: true },
  { start: "(?:send|give|tell|share with) me [^.!?]* (?:and|so) I(?:'ll| will| can)", cue: false },
  // Notes about the draft: "I've chosen a warm tone." "I have deliberately avoided inventing details."
  {
    start:
      "(?:note: )?I(?:'ve| have) (?:deliberately |intentionally |also |purposely |purposefully )?(?:framed|taken|chosen|opted|kept|used|left|aimed|tried|written|avoided|focused|included|added|assumed|leaned|gone|structured|emphasi[sz]ed|made|adopted|positioned|steered)",
    cue: true,
  },
  { start: "(?:note: )?I(?:'ve| have) (?:deliberately|intentionally) (?:avoided|left out|omitted)", cue: false },
  {
    start:
      '(?:note: )?this (?:version|draft|rewrite|template|copy) (?:assumes|keeps|leans|uses|avoids|focuses|emphasi[sz]es|aims|comes in|is written|is designed)',
    cue: false,
  },
  { start: '(?:note: )?this is (?:an? )?(?:illustrative|fictional|sample|generic|placeholder)', cue: false },
  // "That comes in right around 300 words."
  {
    start: "(?:that|this|it)(?:'s| is| comes in)(?: (?:right|at|around|about|under|just|roughly|exactly|only|over))* \\d+ words",
    cue: false,
  },
  {
    start:
      "I(?:'d| would) (?:recommend|suggest) (?:replacing|adding|personali[sz]ing|tailoring|swapping|adjusting|customi[sz]ing|tweaking|filling in)",
    cue: false,
  },
];

/**
 * Summary crutches that open the closing paragraph. Matched at the start of
 * the paragraph and followed by a comma. "Overall," and "In the end," are left
 * out: people use them to open ordinary paragraphs ("In the end, she left").
 */
export const SUMMARY_OPENERS =
  '(?:in conclusion|in summary|to sum up|to summari[sz]e|to conclude|in closing|all in all|ultimately|at the end of the day)';
