# Gemini web app (gemini.google.com) DOM notes

These notes come from one session collecting 30 replies at `https://gemini.google.com/app` (late November 2026, desktop Chrome, mode picker set to "Auto"). The extension was not used. I worked through DevTools-style `javascript_exec` calls in the page, plus synthetic mouse and keyboard input.

Labels used below:

- **observed**: seen directly, through a DOM query result, the accessibility tree or a screenshot.
- **inferred**: what I believe from indirect evidence. Verify these before relying on them.

Gemini is an Angular app. Class names like `ng-tns-c1716296530-37` and `ng-star-inserted` are generated, so don't select on them. The custom element tag names below were stable across all 30 chats.

---

## 1. Conversation turns

| What | Selector | Status |
|---|---|---|
| Model response (one per turn) | `model-response` | observed |
| User message | `user-query` | observed |
| Latest response | `[...document.querySelectorAll('model-response')].pop()` | observed |
| Rendered answer body inside a response | `model-response .markdown` (full class list seen: `markdown markdown-main-panel md-content`) | observed |
| Wrapper chain above the message body | `model-response-content > … > structured-content-container > div > message-content > div > div > response-element …` (path seen while walking up from a suggestion button) | observed |

- **User messages vs responses (observed).** They are separate custom elements. Nothing needs to be classified by role or position.
- **User message text (observed).** `user-query` `innerText` starts with a visually hidden "You said " prefix and then the prompt, sometimes with the prompt text appearing twice: `"You said <prompt>\n\n<prompt>"`. Strip the prefix, or read a more specific child. I did not identify that child.
- **Before the first token (observed).** While waiting, `document.querySelectorAll('model-response').length` was **0**, even though the `user-query` and a spinner were already on screen. That wait lasted up to about 100 s on slow turns. The `model-response` element only appears once streaming starts.

## 2. Streaming and completion detection

- **Stop button (observed).** While generating, a document-level button matching `button[aria-label*="Stop"]` exists. Visually it is a square stop icon at the right of the composer.
- **Streaming markup (observed).** The first paragraph gets class `first-token`, e.g. `p.first-token > span.first-token`. Text is wrapped in many `<span>`s, roughly one per token or chunk. After the reply finishes, inline `<span>`s were still present inside `<p>`, mixed with `<b>`, `<i>` and text nodes.
- **Completion test used for all 30 replies (observed, reliable):**
  1. no `button[aria-label*="Stop"]` in the document, **and**
  2. the latest `model-response` contains buttons whose `aria-label` (or `mattooltip`) includes **`Copy`**. The action row aria-labels seen were `"Redo"`, `"Copy"`, `"Show more options"`.

  The action buttons only appear once the reply is done.
- **Gap between the two signals (observed).** Once I saw Stop absent while the action row was not there yet. Require both signals.
- **Suggestion buttons arrive with the action row (inferred).** Suggestion/follow-up buttons (section 4) seemed to render at the same time as the action row. Wait about 500 ms after completion before extracting.
- **Rendering tied to the foreground tab (inferred).** Streaming looked tied to rendering, not network arrival. When another tab in the same window was in the foreground, progress in my tab sometimes appeared to stall and then jumped forward after the tab was screenshotted or brought forward. `document.visibilityState` read `"visible"` during at least one stall, so this is not proven. A MutationObserver plus the completion test above is safer than timers.

## 3. Composer (input) and submitting

- **Accessible name (observed).** The accessibility tree showed a textbox named **"Enter a prompt for Gemini"**. The placeholder text visible on screen was "Ask Gemini".
- **Selector I used (observed to work).** `document.querySelector('rich-textarea .ql-editor, [aria-label="Enter a prompt for Gemini"]')`. Calling `.focus()` on the result made it `document.activeElement`.
- **Which branch matched (not checked).** I did not record whether the matched node was the `.ql-editor` or the aria-labelled one, or whether they are the same node.
- **Editor type (inferred).** `rich-textarea` wrapping a Quill editor: a `contenteditable` div with class `ql-editor`. It is not a `<textarea>`.
- **Reading the content (observed).** `textContent` read `""` when empty.
- **How text went in (observed).** After `.focus()`, I used the automation tool's "type" action. That sends real key events through the Chrome debugger, character by character. I did **not** set `innerHTML`/`textContent` or dispatch synthetic `input` events, so I can't say whether direct DOM writes are picked up by Quill or Angular.
  - Straight double quotes in a prompt (`"Atomic Habits"`, `"About us"`) were typed fine.
- **How it was submitted (observed).** Pressing **Return** (Enter key) in the editor sent the message. I never clicked a send button, so I have **no observed selector for it**.
  - The accessibility tree had two unlabeled buttons next to the composer. Their purpose is unknown.
  - The other composer controls (observed accessible names):
    - `"Upload and tools"`
    - `"Dictate (⌘⇧D)"`
    - `"Open mode picker, currently Auto"`. The current mode is readable from this aria-label: `[aria-label^="Open mode picker"]`.
- **Enter inserting a newline (inferred).** If you inject text programmatically, Enter may need the editor focused and Quill's internal state updated. Test against real key events.

## 4. Elements inside a reply (`.markdown` subtree)

Standard Markdown comes out as normal HTML (all observed):

- `h1`, `h2`, `h3`, `h4`
- `p`
- `ul`/`ol` > `li`
- `b` for bold. Seen as `<b>`, not `<strong>`.
- italics. They appeared in output, but I did not check whether the tag is `<i>` or `<em>`.
- `blockquote` containing `p` and lists. CSS styles it in italics, but the DOM carries no `<i>`.
- `br` inside `p`
- `table`/`tr`

Gemini-specific widgets come next. Several are wrapped in `div.attachment-container` (classes seen: `md-has-block-component`, `unknown`) and then `response-element` (sometimes with class `no-md`).

### 4a. Suggestion buttons, multiple choice ("elicitations")

Status: observed.

```
.markdown > div.attachment-container.md-has-block-component
  > response-element > elicitations
      (title text, e.g. "Want to tailor this post further?", outside the buttons)
      ... div > div > button > div > ... gem-icon   (one button per suggestion)
```

- `button.textContent` is the suggestion label, already clean with no icon text.
- The title is the text of `elicitations` once the buttons are removed.
- Appeared at the end of most replies with 1–3 buttons. Sometimes there was only a title and no buttons.

### 4b. Single follow-up button ("follow-up")

Status: observed.

```
response-element > follow-up > div > div > button > span   ("Yes")
```

- This is a different element from `elicitations`. It has a question title and a single "Yes" button.
- An extractor that only knows about `elicitations` silently drops the "Yes".

### 4c. Citation / source chips

Status: observed.

```
p > sources-carousel-inline > source-inline-chip > div > button > div > span   (source name)
```

- These sit **inline at the end of a `<p>`**, inside the `.markdown` subtree.
- The rendered label looks like "PMC · NIH +2"; the leaf span text read "PMC - NIH".
- The chip text gets mixed into paragraph text unless `sources-carousel-inline` is excluded.

### 4d. Inline highlighted terms ("expansion links")

Status: observed.

```
p > response-element.no-md > expansion-link
      > button.ec-anchor
          > span.ec-anchor-text        ("neuroplasticity")
          > sup.ec-cue.hide-from-message-actions   ("?")
```

- This is a word **in the middle of a sentence** wrapped in a button.
- **If your text extraction skips `<button>` elements, the word disappears and leaves a gap.** I hit this as "remarkable , meaning".
- Keep `.ec-anchor-text` and drop `sup.ec-cue`.

### 4e. Image carousel

Status: observed.

```
.markdown > div.attachment-container.unknown > response-element.no-md
  > base-carousel.has-spark-image-style(.is-at-scroll-start)
    > carousel.lm-enabled > div.carousel-scroll-area > div.carousel-container
      > div.carousel-card.carousel-image
        > div.spark-carousel-caption.ellipsis   ("<caption>. Source: <site> / <page title>")
```

- It appeared in the travel post, between the first paragraph and the first heading, with about 4 cards.
- `textContent` of the response includes every caption and its "Source: …" text. Exclude `base-carousel`.

### 4f. Code blocks

Status: observed.

```
code-block.enable-luminous-code-block
  > div.code-block > div.formatted-code-block-internal-container > div.animated-opacity
      > div.code-block-decoration.header-formatted
          > span                 (language label, e.g. "TypeScript")
          > div.buttons          (copy etc.)
      > pre > code.code-container.formatted
```

- `code` has **no `language-*` class**. The language exists only as the header label text.
- Plain `textContent` of the block gives "TypeScript" followed by the code.

### 4g. Tables

- **observed:** `table` with `tr` rows and header and data cells inside `.markdown`. I converted them with `tr` and `tr.children`.
- **inferred:** a wrapper custom element (possibly `table-block`) around the table, similar to `code-block`. I did not inspect it.

### 4h. Arrows, emoji, dashes and other characters

Status: observed.

- Emoji, `—`, `–`, `’`, `→` and `•` came through as plain characters in text nodes. They were not images.
- Some "lists" are **not** `<ul>`. They are lines starting with `→ ` or `• `, separated by `<br>` inside one `<p>`.

### 4i. Bold without a line break

Status: observed.

Sometimes a bold lead-in is followed directly by text with no `<br>` or space, e.g. `<b>Morning: …</b>Start …`. Within the same reply, other paragraphs had a `<br>` after the bold. These differences are in the DOM; they are not caused by extraction.

## 5. New chat and temporary chat

- **New chat (observed).** `document.querySelector('a[href="/app"]').click()` starts a new chat in-app without a page reload: SPA navigation, so `window` globals persist. Wait about 2.5 s, then `model-response` count is 0.
- **Toggle selectors (observed).**
  - `button[aria-label="Turn on temporary chat"]` when off.
  - `button[aria-label="Turn off temporary chat"]` when on.
  - Calling `.click()` on it from JS worked. On the empty screen it sits at the top right.
- **Indicators (observed).**
  - The page shows the header text **"Temporary chat"** above the conversation.
  - The empty-state heading changes to "Just stopping by?" with a note that temporary chats don't appear in recent chats and are kept for 72 hours.
  - A plain check that worked: `/Temporary chat/.test(document.body.innerText)`.
- **Reset after new chat (observed).** Temporary mode **turns off when you start a new chat** through the "New chat" link: the button reverts to "Turn on temporary chat". It must be turned on again for every chat.
- **URL (observed).** The URL stayed `/app` for temporary chats; no conversation id appeared in the address bar. After the first toggle the URL had a `?pli=1` query from sign-in, which did not matter.

## 6. Stalls and the "Reconnecting" state

All items in this section were observed.

- **Mid-reply stall.** Twice, streaming stopped mid-reply: response `innerText` length stayed constant for over 3 minutes while `button[aria-label*="Stop"]` was still present. Hovering and waiting did not help.
- **"Reconnecting" banner.** Once, a banner appeared above the composer: **"Reconnecting to response…"** / **"Resuming your response where you left off."** The partial reply froze after its first sentence and never resumed in about 2 minutes. I did not capture a selector for the banner.
- **Long waits with no element.** Several turns sat in the pre-token spinner state for 90–100 s with no `model-response` element at all.
- **What fixed it.** Clicking "New chat" during a stall worked; there was no confirmation dialog. After repeated stalls, a **full page reload** (navigating to `/app` again) brought replies back to about 10–30 s. A content script should handle a turn that never completes: time out, and don't block on it.

## 7. Content Gemini injects into replies

Status: observed.

With the account's Gemini Apps Activity off, replies to email-style prompts included a paragraph inside `.markdown` saying Gmail drafting is unavailable. That paragraph is ordinary `<p>` content and can't be told apart structurally from the reply itself.

## 8. Quirks and what broke

- **Throttling in background tabs (inferred).** Long `await setTimeout` polling loops inside one evaluated script hit a 45 s debugger timeout ("renderer may be frozen") when the tab was not in the foreground. Short, repeated checks worked better. A content script should use a `MutationObserver` on the latest `model-response`, not long polling.
- **Button-skipping extractors lose content (observed).** A naive DOM-to-text walk that drops all `<button>`s loses inline highlighted terms (4d) and suggestion labels (4a, 4b). One that keeps everything picks up citation chips (4c), carousel captions (4e) and code headers (4f). You need explicit rules per widget tag:
  - **Keep:** `.ec-anchor-text`.
  - **Drop:** `sources-carousel-inline`, `source-footnote` (inferred name), `base-carousel`, `.code-block-decoration`, `mat-icon`, `sup.ec-cue`.
  - **Handle specially:** `elicitations` and `follow-up`.
- **Containers that mix blocks and inline nodes (observed).** `response-element` can contain block widgets or sit inline inside a `<p>`. Decide block vs inline by context; don't assume one or the other.
- **Raw HTML contains URLs (inferred).** Reading `outerHTML`/`innerHTML` of replies returned URLs with query strings (source chips, images). The automation tool's output filter blocked that output, which is a tooling issue, not a Gemini one. Expect long tracking URLs in that markup.
