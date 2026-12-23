const dialog = document.querySelector('#waitlist-dialog');
const privacy = document.querySelector('#privacy-dialog');
const form = document.querySelector('#waitlist-form');
const contact = document.querySelector('#contact');
const error = document.querySelector('#form-error');
const submit = form.querySelector('[type=submit]');
let opener;
let submitted = false;
let toastTimer;
document.querySelector('#year').textContent = new Date().getFullYear();
document.querySelectorAll('[data-join]').forEach(button => button.addEventListener('click', () => {
  opener = button;
  dialog.showModal();
  if (!submitted) document.querySelector('#name').focus();
}));
document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
dialog.addEventListener('close', () => opener?.focus());
for (const modal of [dialog, privacy]) modal.addEventListener('click', event => {
  const rect = modal.getBoundingClientRect();
  if (event.target === modal && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)) modal.close();
});
document.querySelector('#privacy-open').addEventListener('click', () => privacy.showModal());
document.querySelector('#form-privacy').addEventListener('click', () => privacy.showModal());
form.addEventListener('change', event => {
  if (event.target.name !== 'method') return;
  const email = event.target.value === 'email';
  contact.type = email ? 'email' : 'tel';
  contact.autocomplete = email ? 'email' : 'tel';
  contact.placeholder = email ? 'you@example.com' : '+1 555 123 4567';
  contact.value = '';
  contact.maxLength = email ? 254 : 30;
  document.querySelector('#contact-label').textContent = email ? 'Email address' : 'Phone number (include country code)';
  error.hidden = true;
  contact.focus();
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submit.disabled || submitted) return;
  const values = Object.fromEntries(new FormData(form));
  values.name = values.name.trim();
  values.contact = values.contact.trim();
  error.hidden = true;
  if (!values.name || (values.method === 'phone' && !/^\+[1-9]\d{6,14}$/.test(values.contact.replace(/[\s().-]/g, '')))) {
    error.textContent = !values.name ? 'Please enter your name.' : 'Please include your country code, for example +1 555 123 4567.';
    error.hidden = false;
    (!values.name ? document.querySelector('#name') : contact).focus();
    return;
  }
  submit.disabled = true;
  form.setAttribute('aria-busy', 'true');
  document.querySelector('#submit-label').textContent = 'Saving your spot…';
  try {
    const response = await fetch('/api/waitlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values), signal: AbortSignal.timeout(25000) });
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
    const toast = document.querySelector('#toast');
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 6000);
  } catch (cause) {
    error.textContent = cause.name === 'TimeoutError' ? 'This is taking a little longer. Please try again.' : cause.message === 'Failed to fetch' ? 'Check your connection and try again.' : cause.message;
    error.hidden = false;
  } finally {
    submit.disabled = false;
    form.removeAttribute('aria-busy');
    document.querySelector('#submit-label').textContent = 'Save my spot';
  }
});
