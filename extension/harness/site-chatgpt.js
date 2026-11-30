// chatgpt.com markup, as recorded in extension/notes/dom-chatgpt.md.
// Build-hashed class names are imitated but never relied on by the adapter.
(() => {
  const broken = Harness.broken;
  // ?broken=replies renames the reply body attribute; ?broken=composer drops the form, id and role.
  const BODY_ATTR = broken === 'replies' ? 'data-response-content' : 'data-response-body';
  const conversationId = 'c0ffee00-1111-4222-8333-444455556666';
  const conversation = document.getElementById('thread');

  const h = (html) => {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  };

  let turn = 0;
  const site = {
    host: 'chatgpt.com',
    conversation: () => conversation,
    userTurn(text) {
      const el = h(`
        <div class="group flex flex-col" data-talvt-turn-state="complete">
          <div data-content-search-unit-key="${conversationId}:${turn}:user" data-chatgpt-search-unit-key="${conversationId}:${turn}:user">
            <h4 class="sr-only" data-conversation-role="user">You said:</h4>
            <div class="user-bubble"><div class="whitespace-pre-wrap"></div></div>
          </div>
        </div>`);
      el.querySelector('.whitespace-pre-wrap').textContent = text;
      turn++;
      return el;
    },
    assistantTurn(index) {
      const id = `msg-${index + 1}`;
      const root = h(`
        <div class="group flex flex-col" data-talvt-turn-state="streaming">
          <div data-content-search-unit-key="${conversationId}:${turn}:assistant" data-chatgpt-search-unit-key="${conversationId}:${turn}:assistant" data-chatgpt-search-message-ids="${id} ${id}">
            <h4 class="sr-only" data-conversation-role="assistant">ChatGPT said:</h4>
            <div class="group/activity-header activity"><button type="button" class="activity-button">Thinking</button></div>
            <div ${BODY_ATTR}="${id}">
              <div class="MarkdownRoot-rZKhxa markdown" data-markdown-text-style="" data-selected-text-overlay-target="">
                <div data-chatgpt-selection-message-id="${id}" data-chatgpt-selection-conversation-id="local-chatgpt:${conversationId}">
                  <div data-markdown-copy="contents" data-dil-source-message-id="${id}" data-chatgpt-copy-reference="">
                    <div data-dil-response="" data-dil-message-id="${id}" data-d-direction="col" class="DilRenderer-temL23 DilResponseRoot-a1"></div>
                  </div>
                </div>
              </div>
            </div>
            <div class="turn-actions" hidden>
              <button type="button" aria-label="Copy">Copy</button>
              <button type="button" aria-label="Good response">Good</button>
              <button type="button" aria-label="Bad response">Bad</button>
            </div>
          </div>
        </div>`);
      turn++;
      const dil = root.querySelector('[data-dil-response]');
      let body;
      if (index === 0) {
        // The first reply puts its draft in a "Writing" widget, with the model's note before it.
        dil.appendChild(
          h(`<p class="TextBase-kDAqPL Text-b2" data-d-component="text" data-d-text-flow="">Here is a draft you can post as it is.</p>`),
        );
        const widget = h(`
          <div data-client-defined-widget="writing_block" data-id="1714" class="writing-card">
            <div class="writing-head"><span class="writing-label">Writing</span>
              <span class="writing-buttons"><button type="button" aria-label="Copy">Copy</button><button type="button" aria-label="Expand">Expand</button></span>
            </div>
            <div data-markdown-copy-content="true" dir="auto">
              <div class="ProseMirror" contenteditable="true" role="textbox" aria-label="Start writing" translate="no"></div>
            </div>
          </div>`);
        dil.appendChild(widget);
        body = widget.querySelector('.ProseMirror');
      } else {
        body = h('<div class="dil-blocks"></div>');
        dil.appendChild(body);
      }
      return {
        root,
        body,
        finish() {
          root.setAttribute('data-talvt-turn-state', 'complete');
          root.querySelector('.activity-button').textContent = 'Worked for 12s';
          root.querySelector('.turn-actions').hidden = false;
        },
      };
    },
    composer() {
      const mount = document.getElementById('composer');
      const el =
        broken === 'composer'
          ? h(`<div class="composer-box"><div class="prompt-editor" contenteditable="true" data-placeholder="Ask ChatGPT"></div><button type="button" class="send-btn" aria-label="Submit">↑</button></div>`)
          : h(`<form class="composer-box"><div id="prompt-textarea" class="ProseMirror" contenteditable="true" role="textbox" aria-label="Chat with ChatGPT" data-placeholder="Ask ChatGPT"><p><br></p></div><button type="button" data-testid="send-button" aria-label="Send" class="send-btn">↑</button></form>`);
      mount.appendChild(el);
      el.addEventListener('submit', (e) => e.preventDefault());
      return { editor: el.querySelector('[contenteditable]'), send: el.querySelector('button') };
    },
    setBusy(busy) {
      const send = document.querySelector('.send-btn');
      if (!send) return;
      if (busy && broken !== 'composer') {
        send.setAttribute('data-testid', 'stop-button');
        send.setAttribute('aria-label', 'Stop streaming');
        send.textContent = '■';
      } else if (broken !== 'composer') {
        send.setAttribute('data-testid', 'send-button');
        send.setAttribute('aria-label', 'Send');
        send.textContent = '↑';
      }
    },
  };
  void Harness.start(site);
})();
