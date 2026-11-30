# Chrome Web Store listing: Deslop

Copy for the store's fields. Limits checked by `tests/extension/dist-static.test.ts`: name 75 characters at most, short description 132 at most. The same test runs the linter over the copy in this file and requires a clean score.

## Name

Deslop: remove AI tone from ChatGPT writing

## Short description

Sound like yourself. Deslop underlines the chatbot habits in ChatGPT, Gemini and Claude replies before you post them on LinkedIn.

## Full description

Sound like yourself. Catch the AI tells before your readers do.

You asked ChatGPT for a LinkedIn post. It came back with "Great question!", a rocket emoji on every bullet and a line that says it's not a trend, it's a revolution. Your readers have seen those habits a thousand times, and they notice.

Deslop marks them for you, right in the chat.

What it does:

- Underlines the chatbot habits in every reply on ChatGPT, Gemini and Claude: stock phrases, filler openers and closers, piles of em dashes, emoji bullets, hashtag stacks and more. Hover an underline to see why it was flagged, in plain words.
- Gives each reply a slop score from 0 to 100, so you can tell at a glance whether it needs work.
- One Deslop button asks the same chatbot for a rewrite without those habits. It sends the request in your chat, keeps your facts, numbers, names and links, and shows the new score next to the old one, for example 62 → 11.
- Thumbs up or down on a rewrite to keep a private record of what worked for you. Export it any time as a file, or clear it from the toolbar popup.
- Copy a before and after card as an image to share.
- For a draft that is not in a chatbot (an email, a cover letter, a post), click the toolbar icon, paste it, and copy a ready-made rewrite prompt.

What it is not:

Deslop is a style checker. It is not an AI detector and it does not try to get text past one. A score cannot prove who wrote something, and people write these patterns too. Use it to edit your own writing.

Private by design:

Everything runs in your browser. Deslop has no account, no API key and no setup. It never sends your text anywhere and makes no network requests of its own. The only message it ever sends is the rewrite request, typed into your own chat, after you click the button.

Works with ChatGPT (chatgpt.com), Gemini (gemini.google.com) and Claude (claude.ai). Free and open source.

## Category

Productivity (Workflow and planning tools are a poor fit; Productivity > Tools if offered).

## Search terms this copy is written for

ChatGPT writing, remove AI tone, AI humanizer (the listing does not promise detector evasion), LinkedIn post, AI writing checker, chatbot writing style, sound less like AI.

## Screenshots (1280x800), five ideas with captions

1. A ChatGPT reply drafting a LinkedIn post, with wavy underlines and the pill reading "Slop 62, full of chatbot habits". Caption: "See the chatbot habits in every reply."
2. The pointer on an underline, the tooltip open: "Stock phrase. Chatbots reach for the same handful of phrases." Caption: "Hover to see why, in plain words."
3. The rewrite reply under the request, its pill reading "62 → 11" with the thumbs. Caption: "One click asks for a cleaner rewrite. Your facts stay put."
4. The toolbar popup with a pasted email, its score and the list of tells. Caption: "Check any draft: paste it in the toolbar popup."
5. The before and after image card. Caption: "Share your before and after."

Also needed: a 440x280 small promo tile (the mark on the brand's paper colour with the line "Sound like yourself"), and the 128x128 icon from `extension/dist/icons/icon-128.png`.

## Privacy practices tab

### Single purpose

Deslop checks the writing style of chatbot replies on ChatGPT, Gemini and Claude, shows which passages read as machine-made, and on request asks the same chatbot for a rewrite.

### Permission justifications

- `storage`: keeps three small things on your computer: which of the three sites you switched Deslop off on, whether you have seen the one-time note about the Deslop button, and the thumbs up or down you gave rewrites. The ratings leave the browser only when you export them as a file, and Clear feedback in the toolbar popup deletes them. Nothing is synced or sent.
- Host permission `https://chatgpt.com/*`: reads ChatGPT replies on the page to underline and score them, and types the rewrite request into the chat box when you click Deslop.
- Host permission `https://gemini.google.com/*`: the same, for Gemini.
- Host permission `https://claude.ai/*`: the same, for Claude.

### Remote code

No. All code ships in the package. The extension loads no remote scripts and makes no network requests.

### Data usage

Deslop does not collect or transmit any user data. It does not collect personally identifiable information, health, financial, authentication, personal communications, location, web history, user activity or website content off the device. Reply text is read on the page, checked in the browser and never leaves it. The ratings you give are stored only in the browser's local storage; you can export them as a file or delete them with Clear feedback in the toolbar popup, and removing the extension deletes them too.

Certify: the developer does not sell or transfer user data to third parties, does not use or transfer it for purposes unrelated to the single purpose, and does not use or transfer it to determine creditworthiness or for lending.
