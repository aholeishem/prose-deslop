// claude.ai markup: UNVERIFIED. There are no field notes for claude.ai; this
// page reproduces the structure the adapter guesses at (font-claude-response,
// data-is-streaming, data-testid="user-message", a ProseMirror composer and a
// "Send message" button), so the harness checks the adapter's logic, not the
// real site. A real-site check with "Load unpacked" is still required.
(() => {
  const broken = Harness.broken;
  const REPLY_CLASS = broken === 'replies' ? 'font-claude-reply' : 'font-claude-response';
  const conversation = document.getElementById('thread');

  const h = (html) => {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  };

  const site = {
    host: 'claude.ai',
    conversation: () => conversation,
    userTurn(text) {
      const el = h(`<div class="user-row"><div data-testid="user-message" class="font-user-message"><p class="whitespace-pre-wrap"></p></div></div>`);
      el.querySelector('p').textContent = text;
      return el;
    },
    assistantTurn() {
      const root = h(`
        <div class="assistant-row" data-is-streaming="true">
          <div class="${REPLY_CLASS}"><div class="standard-markdown grid-cols-1"></div></div>
          <div class="msg-actions" hidden><button type="button" aria-label="Copy">Copy</button><button type="button" aria-label="Retry">Retry</button></div>
        </div>`);
      return {
        root,
        body: root.querySelector('.standard-markdown'),
        finish() {
          root.setAttribute('data-is-streaming', 'false');
          root.querySelector('.msg-actions').hidden = false;
        },
      };
    },
    composer() {
      const mount = document.getElementById('composer');
      const el =
        broken === 'composer'
          ? h(`<fieldset class="composer"><div class="tiptap-editor" contenteditable="true" data-placeholder="Reply to Claude"><p><br></p></div><button type="button" class="send-btn" aria-label="Submit">↑</button></fieldset>`)
          : h(`<fieldset class="composer"><div class="ProseMirror" contenteditable="true" role="textbox" aria-label="Write your prompt to Claude" data-placeholder="Reply to Claude"><p><br></p></div><button type="button" class="send-btn" aria-label="Send message">↑</button></fieldset>`);
      mount.appendChild(el);
      return { editor: el.querySelector('[contenteditable]'), send: el.querySelector('button') };
    },
    setBusy(busy) {
      let stop = document.querySelector('.stop-btn');
      if (busy && !stop) {
        stop = h('<button type="button" class="stop-btn" aria-label="Stop response">■</button>');
        document.querySelector('.composer').appendChild(stop);
      } else if (!busy && stop) {
        stop.remove();
      }
    },
  };
  void Harness.start(site);
})();
