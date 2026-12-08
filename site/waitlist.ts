import { WAITLIST_FORM_ACTION } from '../src/browser/config.js';

/**
 * Turn on a waitlist form once WAITLIST_FORM_ACTION is set. Until then its
 * controls stay disabled, the note keeps saying the list opens soon, and a
 * submit (by Enter, say) goes nowhere.
 */
export function wireWaitlist(form: HTMLFormElement, note: HTMLElement, openNote: string): void {
  if (!WAITLIST_FORM_ACTION) {
    form.addEventListener('submit', (event) => event.preventDefault());
    return;
  }
  form.action = WAITLIST_FORM_ACTION;
  for (const control of form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input, select, button')) {
    control.disabled = false;
  }
  note.textContent = openNote;
}
