export const INVALID_CONTACT_MESSAGE = 'Invalid. Please enter a valid email or phone number.';

// Format validation only: this does not establish ownership or deliverability.
export function parseContact(value) {
  if (typeof value !== 'string' || value.length > 254) return null;
  const contact = value.trim();
  if (contact.includes('@')) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) return null;
    return { method: 'email', contact: contact.toLowerCase() };
  }
  const phone = contact.replace(/[\s().-]/g, '');
  if (!/^\+[1-9]\d{6,14}$/.test(phone)) return null;
  return { method: 'phone', contact: phone };
}
