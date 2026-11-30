# chatgpt.com DOM notes (for a content script)

These notes come from one session of about 30 Temporary Chat turns on the web app (late Nov 2026), with the account's default reasoning model at "High" thinking effort. Labels:

- **observed**: I saw it directly in a DOM query result or a screenshot.
- **inferred**: my best reading of the evidence. It was not checked directly.

Class names look build-hashed (`MarkdownRoot-rZKhxa`, `DilRenderer-temL23`, `TextBase-kDAqPL`), so don't select on them. Use the `data-*` and `aria-*` attributes instead.

## 1. Finding assistant replies (and telling them from user messages)

- **observed**: `[data-message-author-role]` matched **zero** elements, and so did `[data-message-model-slug]`. The selectors people commonly use for older ChatGPT builds do not work on this build.
- **observed**: `[data-testid^="conversation-turn"]`, `article` and `[data-turn]` also matched nothing inside `main`.
- **observed**: each assistant turn has a screen-reader heading, `h4.sr-only[data-conversation-role="assistant"]`, whose text is "ChatGPT said:". The page text also showed "You said:" before the user prompt.
  - **inferred**: the user turn's heading carries `data-conversation-role="user"`. I did not query it.
- **observed**: the heading's parent is
  `div[data-content-search-unit-key="<conversation-uuid>:<index>:assistant"]`. That div also has the same value in `data-chatgpt-search-unit-key`, plus `data-chatgpt-search-message-ids="<message-id> <message-id>"`.
  - The `:assistant` suffix on the unit key is a reliable way to tell the role apart. **inferred**: user turns end in `:user`.
- **observed**: the reply body is `div[data-response-body="<message-id>"]`. I always took the **last** `[data-response-body]` in the document as the newest reply, and it was correct every time.
- **observed**: the nesting inside the body, outer to inner:
  - `div[data-response-body]`
  - `div[data-chatgpt-selection-message-id][data-chatgpt-selection-conversation-id="local-chatgpt:<uuid>"]`
  - `div[data-markdown-copy="contents"][data-dil-source-message-id][data-chatgpt-copy-reference]`
  - `div[data-dil-response][data-dil-message-id][data-d-direction="col"]` (class `DilRenderer… DilResponseRoot…`)
  - the actual content blocks
- **observed**: the direct child of `[data-response-body]` is a `div` with `data-markdown-text-style` and `data-selected-text-overlay-target`. Its class starts with `MarkdownRoot-`.
- **observed**: above the body is a "Worked for Ns" activity header. It contains a `div` with class `group/activity-header` and a `button` labelled "Worked for 12s".
  - While the model is still thinking, the same spot shows "Thinking" or a one-line thought summary.
  - It is outside `[data-response-body]`, so extracting from the body leaves it out automatically.
- **observed**: the conversation uuid in the unit key is not the same as the `/c/<id>` id in the URL.

## 2. Detecting that a reply finished streaming

- **observed**: an ancestor `div.group.flex.flex-col[data-talvt-turn-state]` wraps each turn. When the turn was finished it read `data-talvt-turn-state="complete"`.
  - This attribute was my main completion signal. I polled until the last `[data-talvt-turn-state]` was `complete`, the stop button was gone and a `[data-response-body]` existed, then waited another 1.5 s and read the body.
  - This never produced a truncated reply across 30 turns.
  - **inferred**: other values appear mid-stream. I never logged one.
- **observed (screenshot)**: during generation the composer's send button becomes a filled blue square (a stop button). Afterwards it returns to a faded arrow-up send button.
- **inferred / unverified**: the stop button selector. I checked `[data-testid="stop-button"], button[aria-label*="Stop"]`, but every successful check ran after completion, so I never confirmed that the selector matches while streaming.
- **observed (screenshot)**: when a reply is done, an action row appears under it (copy, thumbs, read-aloud, branch, "…"). `find` returned a `button "Copy"`. I didn't use the row as a signal.
- **observed**: `document.title` changes to the prompt text after sending.

## 3. Composer (input) and submitting

- **observed**: on the empty new-chat page the input is centered, with placeholder "Ask ChatGPT". In a temporary chat, after the first turn, the bottom composer's placeholder reads "Temporary chat".
- **not observed**: the composer's tag, `contenteditable` versus `textarea`, and its id. I never queried them.
  - **inferred**: it is a contenteditable ProseMirror editor, as in earlier builds. Verify this.
- **observed**: how I entered and sent text:
  1. Clicked the center of the input with a real mouse click through the automation tool, at about (720, 420) on a 1446×840 viewport on the empty page.
  2. Typed with real keyboard input, which sends genuine key events, not `execCommand` or setting `value`.
  3. Pressed **Return**, which submitted.
  - This worked on all 30 prompts, and the typed text including ASCII double quotes arrived intact (`document.title` matched).
  - I didn't use the send button or any synthetic events.
- **observed** (accessibility tree via `find`):
  - `button "Send"` (disabled while the composer is empty) and `button "Dictate"`.
  - Hidden file inputs named "Take a photo", "Attach photos or videos", "Attach photos" and "Attach files".
  - I don't have their CSS selectors. **inferred**: `button[aria-label="Send"]`.
- **observed**: the model/effort control is
  `button[aria-label="Select ChatGPT model"][aria-haspopup="menu"][data-composer-navigation-target="reasoning"][data-selected-reasoning-effort="high"]`, with visible text "High".
  - Opening it showed only a "Thinking effort" slider. No model name appears anywhere in the UI.
- **observed**: other `find` labels: "New chat", "Save chat", "Open profile menu", and sidebar buttons "Home", "Space", "Scheduled", "Plugins", "Explore", "Sites", "Usage".

## 4. "Writing" block vs the model's trailing note

- **observed**: most prose replies render their main draft inside a widget:
  `div[data-client-defined-widget="writing_block"][data-id="<number>"]`
  - It is a direct child of `[data-dil-response]`.
  - Visually it is a rounded card labelled "Writing", with copy and expand buttons at the top right.
- **observed**: the draft text lives in an editable ProseMirror inside the widget:
  `div.ProseMirror[contenteditable="true"][role="textbox"][aria-label="Start writing"][translate="no"]`
  - Its ancestor is `div[data-markdown-copy-content="true"][dir="auto"]`.
- **observed**: the markup inside that ProseMirror:
  - `<p dir="auto"><span>text</span></p>` for paragraphs.
  - `<strong><span>…</span></strong>` for bold.
  - `<br>` for soft breaks inside a paragraph, for example a bold lead line, then `<br>`, then body text.
  - Headings, lists and `hr` rendered as normal elements. I converted them generically, and the output matched screenshots.
- **observed**: the model's commentary before or after the draft ("I've framed this…", "Note: …") sits **outside** the widget, as siblings inside `[data-dil-response]`. It renders as `p` elements with `class="TextBase-… Text-…"`, `data-d-component="text"` and `data-d-text-flow`.
  - So `[data-client-defined-widget] .ProseMirror` gives the draft only, and `[data-dil-response] > [data-d-component="text"]` gives the commentary. **inferred** that the second selector is exactly right; I saw that structure for one paragraph.
- **observed**: not every reply uses the widget.
  - The blockchain explainer, which had an image, had no `writing_block`.
  - **inferred**: those replies render as ordinary Dil/markdown blocks directly under `[data-dil-response]`.
  - The commentary can come **before** the widget as well as after it (one reply opened with an "I've framed this…" paragraph and then the draft).
- **observed**: the widget's chrome (the "Writing" label and the buttons) is outside `.ProseMirror`. Reading only `.ProseMirror` avoids picking up that UI text.

## 5. Email widget

- **observed**: email-type drafts use the **same** `writing_block` widget with extra fields.
  - The card header shows the subject text plus "Reconnect email" and copy/open buttons.
  - A "Recipients" row was empty in my runs.
  - Then a subject line, then the ProseMirror body.
- **observed**: the subject is in `textarea[aria-label="Subject"][placeholder="Subject"]` inside the widget. The text is in `.value`; `innerText` was empty.
- **observed**: the body is the same `.ProseMirror[aria-label="Start writing"]`.
- **inferred**: there is an input or field for Recipients. I only saw the label.

## 6. Images and diagrams

- **observed**: one reply contained a model-generated diagram as an `<img>` inside the reply body.
  - It had an empty `alt`, no `aria-label`, and was not inside a `<figure>`.
  - Its parents are plain `div`s. `naturalWidth` reported 300.
  - The `src` host read back empty from `new URL(img.src).host`, so it is probably a blob: or data: URL. **inferred**.
- **observed**: the caption under the image is rendered text. My generic block walker picked it up as a standalone paragraph.
  - A leaf `p` / `figcaption` / `div` search for the caption text found nothing, so it is in some other tag. **inferred**: a `span` or a text node.
- **observed**: the image card is a bordered box. The caption sits at its bottom inside the box.

## 7. Temporary chat

- **observed**: `https://chatgpt.com/?temporary-chat=true` opens an empty temporary chat. The heading reads "Temporary chat", with the subtext "This chat won't appear in your conversation history".
- **observed**: after sending, the URL briefly became `/c/local-chatgpt%3A<uuid>?temporary-chat=true` and then `/c/<id>?temporary-chat=true`. The `?temporary-chat=true` query stays the whole time.
- **observed**: indicators inside a temporary chat:
  - A "Temporary chat" pill with an icon in the top bar, next to the chat title.
  - A dashed outline on the user message bubble.
  - The "Temporary chat" placeholder in the composer.
- **observed**: account personalisation (memory or custom instructions) still affected replies in temporary chats.

## 8. Quirks and things that broke

- **observed**: `[data-message-author-role="assistant"]` returned nothing, which is why I had to walk up from the sr-only `h4` (section 1).
- **observed**: a full navigation, even to the same URL, resets `window`, so injected functions are lost.
  - `sessionStorage` survived navigation within the tab, so I kept the converter source there and re-ran it with indirect `(0, eval)(src)`.
  - The page CSP did **not** block eval from the automation tool's context. A content script runs in an isolated world anyway.
- **observed**: SPA turn changes don't reload the page, but I always started each chat with a full navigation.
- **observed**: completion polling inside a single evaluate call was killed after about 45 s by the automation tool's timeout. Thinking plus a long reply sometimes took longer than 45 s, so I had to poll in 35 s chunks. A content script would use a MutationObserver instead.
- **observed**: dumping `outerHTML` of image containers was refused by my tool because of query-string data in `src`. That limit came from the tool, not the page.
- **observed**: apostrophes are mixed within a single reply: curly `’` in some words and straight `'` in others. Reading `textContent` preserves them exactly. Don't normalise them.
- **observed**: emoji include variation selectors, for example `☕️` is U+2615 followed by U+FE0F. These are preserved in `textContent`.
