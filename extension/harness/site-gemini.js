// gemini.google.com markup, as recorded in extension/notes/dom-gemini.md:
// custom elements, <b> for bold, an inline "expansion link" button in the
// middle of a sentence, a citation chip at the end of a paragraph, suggestion
// buttons at the end, and model-response appearing only once streaming starts.
(() => {
  const broken = Harness.broken;
  const RESPONSE_TAG = broken === 'replies' ? 'model-reply' : 'model-response';
  const conversation = document.getElementById('thread');

  const h = (html) => {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  };

  /** Gemini-flavoured markup: <b> for bold, plus the widgets the notes describe. */
  function geminify(html, index) {
    let out = html.replace(/<strong>/g, '<b>').replace(/<\/strong>/g, '</b>');
    if (index === 0) {
      out = out
        .replace(
          'ever-evolving landscape',
          'ever-evolving <response-element class="no-md"><expansion-link><button class="ec-anchor" type="button"><span class="ec-anchor-text">landscape</span><sup class="ec-cue hide-from-message-actions">?</sup></button></expansion-link></response-element>',
        )
        .replace(
          'wellbeing, and talent.</p>',
          'wellbeing, and talent.<sources-carousel-inline><source-inline-chip><div><button type="button"><div><span>PMC - NIH</span></div></button></div></source-inline-chip></sources-carousel-inline></p>',
        );
      out +=
        '<div class="attachment-container md-has-block-component"><response-element><elicitations><div class="elicit-title">Want to tailor this post further?</div><div><div><button type="button"><div>Make it shorter</div></button></div></div></elicitations></response-element></div>';
    }
    return out.replace('<p>', '<p class="first-token">');
  }

  const site = {
    host: 'gemini.google.com',
    transform: geminify,
    conversation: () => conversation,
    userTurn(text) {
      const el = h(`
        <user-query>
          <div class="query-content"><span class="cdk-visually-hidden">You said </span><div class="query-text"><p class="query-text-line"></p></div></div>
        </user-query>`);
      el.querySelector('.query-text-line').textContent = text;
      return el;
    },
    assistantTurn(index) {
      const root = h(`
        <${RESPONSE_TAG}>
          <div class="response-container">
            <div class="response-content"><message-content class="model-response-text"><div class="markdown markdown-main-panel md-content"></div></message-content></div>
            <div class="response-footer"></div>
          </div>
        </${RESPONSE_TAG}>`);
      return {
        root,
        body: root.querySelector('.markdown'),
        finish() {
          root.querySelector('.response-footer').append(
            h('<button type="button" aria-label="Redo" mattooltip="Redo">↻</button>'),
            h('<button type="button" aria-label="Copy" mattooltip="Copy response">⧉</button>'),
            h('<button type="button" aria-label="Show more options">⋮</button>'),
          );
        },
      };
    },
    composer() {
      const mount = document.getElementById('composer');
      const el =
        broken === 'composer'
          ? h(`<div class="input-area"><div class="text-input-v2" contenteditable="true" data-placeholder="Ask Gemini"><p><br></p></div></div>`)
          : h(`<div class="input-area"><rich-textarea><div class="ql-editor textarea" contenteditable="true" role="textbox" aria-label="Enter a prompt for Gemini" data-placeholder="Ask Gemini"><p><br></p></div></rich-textarea><button type="button" class="unlabeled-btn">＋</button></div>`);
      mount.appendChild(el);
      // No send button was ever observed on Gemini; Enter sends. The harness does the same.
      return { editor: el.querySelector('[contenteditable]'), send: null };
    },
    setBusy(busy) {
      let stop = document.querySelector('.stop-btn');
      if (busy && !stop) {
        stop = h('<button type="button" class="stop-btn" aria-label="Stop response">■</button>');
        document.querySelector('.input-area').appendChild(stop);
      } else if (!busy && stop) {
        stop.remove();
      }
    },
  };

  void Harness.start(site);
})();
