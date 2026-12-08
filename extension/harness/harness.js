// Shared engine for the local harness pages. Each page (chatgpt.html,
// gemini.html, claude.html) describes its site's markup in a site-*.js file
// and calls Harness.start(site). This file streams replies token by token,
// runs a fake composer (paste, Enter, send button) and answers a submitted
// message with a canned reply, also streamed.
//
// Query parameters:
//   ?theme=dark            dark chat colours
//   ?broken=replies        rename the reply markup, so Deslop cannot find replies
//   ?broken=composer       rename the composer markup, so Deslop cannot find it
//   ?fast=1                stream faster (for quick checks)
(() => {
  const params = new URLSearchParams(location.search);
  const FAST = params.get('fast') === '1';
  const STEP_MS = FAST ? 8 : 35;
  const STEP_CHARS = 7;

  const CONTENT = {
    firstPrompt: 'Write a short LinkedIn post about remote work.',
    sloppy: `
<p>Great question! Let's delve into the ever-evolving landscape of remote work. It's not just a trend — it's a revolution.</p>
<h3>Why it matters</h3>
<p>In today's fast-paced world, teams need to <strong>unlock the power of</strong> flexibility. Remote work is a game-changer for productivity, wellbeing, and talent.</p>
<ul>
<li>🚀 <strong>Flexibility:</strong> People can work when they are at their best.</li>
<li>💡 <strong>Focus:</strong> Fewer interruptions mean deeper, more meaningful work.</li>
<li>🌍 <strong>Reach:</strong> You can hire from anywhere — truly anywhere.</li>
</ul>
<p>At the end of the day, it's not about where you work — it's about how you work. In conclusion, remote work isn't going anywhere. I hope this helps!</p>`,
    rewrite: `
<p>Remote work stopped being an experiment a few years ago. Most teams I talk to now treat it as the default and the office as the exception.</p>
<h3>What changed</h3>
<p>Three things made it stick. People got to choose their hours, so the early risers and the night owls both did their best work. Meetings got shorter because nobody wanted a fourth video call. And hiring opened up: a team in Ohio can now hire a designer in Lisbon.</p>
<p>It is not free. You have to write more things down, and new hires need more help in their first month. But for most teams the trade is worth it.</p>`,
    own: `
<p>Absolutely! Here's a quick take. Hybrid schedules are a game-changer for many teams, and it's important to note that every company is different. Ultimately, the best approach is the one that works for your people, so it's worth experimenting with a few setups and seeing what sticks. Feel free to ask if you'd like me to tailor this further. I hope this helps!</p>`,
    short: `<p>Sure, happy to help with that.</p>`,
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** Put `html` into `el` with every text node emptied, then refill them a few characters at a time. */
  async function stream(el, html) {
    el.innerHTML = html.trim();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push({ node: n, full: n.data });
    for (const t of nodes) t.node.data = '';
    for (const t of nodes) {
      for (let i = 0; i < t.full.length; i += STEP_CHARS) {
        t.node.data = t.full.slice(0, i + STEP_CHARS);
        await sleep(STEP_MS);
      }
    }
  }

  function editorText(editor) {
    return editor instanceof HTMLTextAreaElement ? editor.value : editor.innerText;
  }

  function setEditorText(editor, text) {
    if (editor instanceof HTMLTextAreaElement) {
      editor.value = text;
      return;
    }
    editor.replaceChildren(
      ...text.split('\n').map((line) => {
        const p = document.createElement('p');
        if (line) p.textContent = line;
        else p.appendChild(document.createElement('br'));
        return p;
      }),
    );
  }

  const Harness = {
    CONTENT,
    params,
    broken: params.get('broken'),
    theme: params.get('theme') === 'dark' ? 'dark' : 'light',
    busy: false,
    replyCount: 0,

    async start(site) {
      this.site = site;
      document.documentElement.dataset.theme = this.theme;
      const { editor, send } = site.composer();
      this.editor = editor;
      this.send = send;
      const update = () => {
        if (send) send.disabled = editorText(editor).trim() === '' || this.busy;
      };
      editor.addEventListener('paste', (e) => {
        const text = e.clipboardData && e.clipboardData.getData('text/plain');
        if (!text) return;
        e.preventDefault();
        setEditorText(editor, text);
        update();
      });
      editor.addEventListener('input', update);
      editor.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          this.submit();
        }
      });
      if (send) send.addEventListener('click', () => this.submit());
      update();
      this.update = update;
      this.controls();
      // The page opens with a person message and a sloppy reply streaming in.
      this.addUser(CONTENT.firstPrompt);
      await this.reply(CONTENT.sloppy, 400);
    },

    addUser(text) {
      this.site.conversation().appendChild(this.site.userTurn(text));
    },

    async reply(html, delay = 700) {
      this.setBusy(true);
      await sleep(FAST ? 50 : delay);
      const turn = this.site.assistantTurn(this.replyCount++);
      this.site.conversation().appendChild(turn.root);
      turn.root.scrollIntoView({ block: 'end', behavior: 'smooth' });
      await stream(turn.body, this.site.transform ? this.site.transform(html, this.replyCount - 1) : html);
      await sleep(FAST ? 50 : 300);
      turn.finish();
      this.setBusy(false);
    },

    setBusy(busy) {
      this.busy = busy;
      this.site.setBusy(busy);
      this.update && this.update();
    },

    submit() {
      const text = editorText(this.editor).trim();
      if (!text || this.busy) return;
      setEditorText(this.editor, '');
      this.update();
      this.addUser(text);
      const html = /rewrite your previous reply/i.test(text) ? CONTENT.rewrite : /^short\b/i.test(text) ? CONTENT.short : CONTENT.own;
      void this.reply(html);
    },

    /** A small panel to drive the page by hand, outside the chat markup. */
    controls() {
      const panel = document.createElement('aside');
      panel.className = 'harness-controls';
      panel.innerHTML = `
        <strong>Harness</strong>
        <button type="button" data-act="theme">Theme</button>
        <button type="button" data-act="site">Site on/off</button>
        <button type="button" data-act="records">Stored records</button>
        <button type="button" data-act="reset">Reset storage</button>
        <pre class="harness-out" hidden></pre>`;
      const out = panel.querySelector('pre');
      const key = this.site.host;
      panel.addEventListener('click', async (e) => {
        const act = e.target && e.target.dataset && e.target.dataset.act;
        if (!act) return;
        const store = chrome.storage.local;
        if (act === 'theme') {
          const url = new URL(location.href);
          url.searchParams.set('theme', this.theme === 'dark' ? 'light' : 'dark');
          location.href = url.toString();
        } else if (act === 'site') {
          const { 'deslop.sites': sites = {} } = await store.get('deslop.sites');
          const next = { ...sites };
          if (next[key] === false) delete next[key];
          else next[key] = false;
          await store.set({ 'deslop.sites': next });
          out.hidden = false;
          out.textContent = `Deslop is ${next[key] === false ? 'off' : 'on'} for ${key}`;
        } else if (act === 'records') {
          const { 'deslop.feedback': records = [] } = await store.get('deslop.feedback');
          out.hidden = false;
          out.textContent = `${records.length} record(s)\n` + JSON.stringify(records.map((r) => ({ decision: r.decision, method: r.method, scores: r.scores, source: r.source })), null, 1);
        } else if (act === 'reset') {
          await store.clear();
          out.hidden = false;
          out.textContent = 'Storage cleared.';
        }
      });
      document.body.appendChild(panel);
    },
  };

  window.Harness = Harness;
})();
