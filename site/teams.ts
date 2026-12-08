// The teams page: no checker, only the waitlist and the launch links.
import { REPO_URL } from '../src/browser/config.js';
import { wireWaitlist } from './waitlist.js';

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}

wireWaitlist($<HTMLFormElement>('team-waitlist'), $('team-waitlist-note'), 'One email when team workspaces open. Nothing else.');

const repo = $<HTMLAnchorElement>('repo');
if (REPO_URL) {
  repo.href = REPO_URL;
  repo.rel = 'noopener';
  repo.hidden = false;
}
