import { parseContact, INVALID_CONTACT_MESSAGE } from './contact.js';

const dialog = document.querySelector('#waitlist-dialog');
const form = document.querySelector('#waitlist-form');
const contact = document.querySelector('#contact');
const error = document.querySelector('#form-error');
const submit = form.querySelector('[type=submit]');
let opener;
let submitted = false;
let retryAt = 0;
document.querySelectorAll('[data-join]').forEach(button => button.addEventListener('click', () => {
  opener = button;
  dialog.showModal();
  if (!submitted) document.querySelector('#name').focus();
}));
document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
dialog.addEventListener('close', () => opener?.focus());
for (const modal of [dialog]) modal.addEventListener('click', event => {
  const rect = modal.getBoundingClientRect();
  if (event.target === modal && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)) modal.close();
});
contact.addEventListener('input', () => {
  contact.removeAttribute('aria-invalid');
  error.hidden = true;
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submit.disabled || submitted) return;
  const values = Object.fromEntries(new FormData(form));
  values.name = values.name.trim();
  values.contact = values.contact.trim();
  error.hidden = true;
  if (!values.name || !parseContact(values.contact) || Date.now() < retryAt) {
    error.textContent = INVALID_CONTACT_MESSAGE;
    error.hidden = false;
    if (values.name) contact.setAttribute('aria-invalid', 'true');
    (!values.name ? document.querySelector('#name') : contact).focus();
    return;
  }
  submit.disabled = true;
  form.setAttribute('aria-busy', 'true');
  document.querySelector('#submit-label').textContent = 'Saving your spot…';
  try {
    const response = await fetch('/api/waitlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values), signal: AbortSignal.timeout(35000) });
    if (response.status === 429 || response.status === 503) {
      const retrySeconds = Number(response.headers.get('Retry-After'));
      if (Number.isFinite(retrySeconds) && retrySeconds > 0) retryAt = Date.now() + Math.min(retrySeconds, 60) * 1000;
    }
    const result = await response.json();
    if (!response.ok || result.ok !== true) throw new Error(result.error || 'We couldn’t save your spot. Please try again.');
    submitted = true;
    document.querySelector('#form-view').hidden = true;
    document.querySelector('#success-view').hidden = false;
    dialog.removeAttribute('aria-describedby');
    dialog.setAttribute('aria-label', 'You’re on the list');
    dialog.removeAttribute('aria-labelledby');
    document.querySelector('#success-view button').focus();
    form.reset();
  } catch {
    error.textContent = INVALID_CONTACT_MESSAGE;
    error.hidden = false;
  } finally {
    submit.disabled = false;
    form.removeAttribute('aria-busy');
    document.querySelector('#submit-label').textContent = 'Join the waitlist';
  }
});
