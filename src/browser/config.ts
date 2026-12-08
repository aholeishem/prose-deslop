/**
 * Launch settings for the web page and the extension. Fill these in before
 * launch; each feature stays hidden or disabled while its value is empty.
 * After changing one, run `npm run build:site`: it also rewrites the page's
 * Content-Security-Policy so a configured form action is the only allowed
 * outside destination.
 */

/** Chrome Web Store listing. Empty: the button reads "Chrome extension coming soon" and is disabled. */
export const CHROME_STORE_URL = '';

/** The open-source repository. Empty: the link is hidden. */
export const REPO_URL = 'https://github.com/aholeishem/prose-deslop';

/**
 * The Deslop rewrite API (see src/server). The extension's Deslop button sends
 * the reply's text here and shows the rewrite in place. The build adds this
 * origin, and only this origin, to the extension's host permissions and
 * connect-src. The default is the local development server (`npm run serve:api`).
 */
export const REWRITE_API_URL = 'http://127.0.0.1:8787';

/** Bearer token the extension sends to the rewrite API. Not a secret (it ships in the bundle); it only tells our clients apart. */
export const REWRITE_API_TOKEN = '';

/** Credit line drawn on the shareable image. */
export const CARD_WATERMARK = 'Checked with Deslop';
