/**
 * Launch settings for the web page and the extension. Fill these in before
 * launch; each feature stays hidden or disabled while its value is empty.
 * After changing one, run `npm run build:site`: it also rewrites the page's
 * Content-Security-Policy so a configured form action is the only allowed
 * outside destination.
 */

/** Chrome Web Store listing. Empty: the button reads "Chrome extension coming soon" and is disabled. */
export const CHROME_STORE_URL = '';

/** Where the Deslop Pro waitlist form posts (a form service URL). Empty: the form is disabled. */
export const WAITLIST_FORM_ACTION = '';

/** The open-source repository. Empty: the link is hidden. */
export const REPO_URL = '';

/**
 * The public web page (the paste-and-score page, which also hosts the Deslop
 * Pro waitlist). The extension popup's "Deslop Pro: join the waitlist" link
 * opens it in a new tab. Empty: the link is hidden.
 */
export const SITE_URL = '';

/** Credit line drawn on the shareable image. */
export const CARD_WATERMARK = 'Checked with Deslop';
