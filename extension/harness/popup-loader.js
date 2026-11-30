// Copy the built popup.html body into this page, then run the built popup.js.
(async () => {
  const html = await (await fetch('../dist/popup.html')).text();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  document.body.append(...doc.body.childNodes);
  const script = document.createElement('script');
  script.src = '../dist/popup.js';
  document.body.appendChild(script);
})();
