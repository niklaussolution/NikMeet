// Shared normalisation/validation for participant fields, used by both the
// single-add form and bulk sheet import so they behave identically.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && EMAIL_RE.test(email);
}

export function normalizeName(raw: unknown): string {
  return String(raw ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Keeps an optional leading "+" and digits only. Spaces, dashes, dots and
 * brackets are removed. Returns '' when empty.
 */
export function normalizeMobile(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const plus = s.startsWith('+') ? '+' : '';
  return plus + s.replace(/\D/g, '');
}

/** 10–15 digits (E.164 max), optional leading "+". Empty is allowed. */
export function isValidMobile(mobile: string): boolean {
  if (!mobile) return true;
  return /^\+?\d{10,15}$/.test(mobile);
}

export interface FieldErrors {
  name?: string;
  email?: string;
  mobile?: string;
}

export function validateParticipantFields(name: string, email: string, mobile: string): FieldErrors {
  const errors: FieldErrors = {};
  if (!name) errors.name = 'Name is required';
  else if (name.length > 120) errors.name = 'Name is too long (max 120)';
  if (!email) errors.email = 'Email is required';
  else if (!isValidEmail(email)) errors.email = 'Invalid email';
  if (!isValidMobile(mobile)) errors.mobile = 'Mobile must be 10–15 digits';
  return errors;
}
