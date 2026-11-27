import { parseEmailAddress } from '@repo/core/email';

/**
 * Who a visitor says they are (plan p07 D7.3, D7.23): pure, shared by `POST /api/g/[slug]/visitor`
 * (identify, with Turnstile), `PATCH …/visitor` (asked again after the setting changed) and the
 * identify dialog. What is asked is the gallery's `settings.identify`:
 * - `none`: nothing (both null; identify takes only the Turnstile token);
 * - `name`: a name (required), an email (optional);
 * - `email`: an email (required), a name (optional);
 * - `either`: one box, `contact`: a value with `@` must be an email, anything else is a name.
 * Names (D3.15): NFC, control/format/bidi characters removed, trimmed, 1–60 characters. Emails go through
 * `parseEmailAddress` (never verified, never mailed: D7.13). A bad email is `INVALID_EMAIL`; anything
 * else wrong is `INVALID_PARAMS` with its field.
 */
export type IdentifyMode = 'none' | 'name' | 'email' | 'either';
export const IDENTIFY_MODES: readonly IdentifyMode[] = ['none', 'name', 'email', 'either'];

export const VISITOR_NAME_MAX = 60;

export type VisitorIdentity = { name: string | null; email: string | null };
export type VisitorInput = VisitorIdentity & { turnstileToken: string };

export type VisitorField = 'name' | 'email' | 'contact';
export type ParseVisitorResult<T> = { ok: true; value: T } | { ok: false; field: VisitorField; code: 'INVALID_PARAMS' | 'INVALID_EMAIL'; message: string };

const INVISIBLE = /[\p{Cc}\p{Cf}]/gu;
const MESSAGES = {
  nameMissing: 'Enter your name.',
  nameLong: `Keep your name to ${VISITOR_NAME_MAX} characters.`,
  emailMissing: 'Enter your email address.',
  emailBad: 'Enter a valid email address.',
  contactMissing: 'Enter your email or your name.',
} as const;

const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const text = (v: unknown): string => (typeof v === 'string' ? v.normalize('NFC').replace(INVISIBLE, '').trim() : '');
const fail = (field: VisitorField, message: string, code: 'INVALID_PARAMS' | 'INVALID_EMAIL' = 'INVALID_PARAMS') => ({ ok: false as const, field, code, message });

type Part = { ok: true; value: string | null } | ReturnType<typeof fail>;

function namePart(raw: unknown, required: boolean, field: VisitorField = 'name'): Part {
  const value = text(raw);
  if (!value) return required ? fail(field, MESSAGES.nameMissing) : { ok: true, value: null };
  return [...value].length > VISITOR_NAME_MAX ? fail(field, MESSAGES.nameLong) : { ok: true, value };
}

function emailPart(raw: unknown, required: boolean, field: VisitorField = 'email'): Part {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return required ? fail(field, MESSAGES.emailMissing) : { ok: true, value: null };
  const email = parseEmailAddress(value);
  return email ? { ok: true, value: email } : fail(field, MESSAGES.emailBad, 'INVALID_EMAIL');
}

/** The identity part alone (the PATCH, and the dialog's own check before it sends). */
export function parseVisitorIdentity(raw: unknown, mode: IdentifyMode): ParseVisitorResult<VisitorIdentity> {
  const body = record(raw);
  if (mode === 'none') return { ok: true, value: { name: null, email: null } };
  if (mode === 'either') {
    const contact = text(body.contact);
    if (!contact) return fail('contact', MESSAGES.contactMissing);
    if (contact.includes('@')) {
      const email = emailPart(contact, true, 'contact');
      return email.ok ? { ok: true, value: { name: null, email: email.value } } : email;
    }
    const name = namePart(contact, true, 'contact');
    return name.ok ? { ok: true, value: { name: name.value, email: null } } : name;
  }
  const name = namePart(body.name, mode === 'name');
  if (!name.ok) return name;
  const email = emailPart(body.email, mode === 'email');
  if (!email.ok) return email;
  return { ok: true, value: { name: name.value, email: email.value } };
}

/** Identify: the identity plus the Turnstile token (checked by the route, after this parse). */
export function parseVisitorInput(raw: unknown, mode: IdentifyMode): ParseVisitorResult<VisitorInput> {
  const identity = parseVisitorIdentity(raw, mode);
  if (!identity.ok) return identity;
  const token = record(raw).turnstileToken;
  return { ok: true, value: { ...identity.value, turnstileToken: typeof token === 'string' ? token : '' } };
}

/** Does a stored visitor have what the gallery now asks (D7.23)? Submit and downloads check it (409 `IDENTITY_REQUIRED`). */
export function identityComplete(visitor: VisitorIdentity, mode: IdentifyMode): boolean {
  switch (mode) {
    case 'none':
      return true;
    case 'name':
      return visitor.name !== null;
    case 'email':
      return visitor.email !== null;
    case 'either':
      return visitor.name !== null || visitor.email !== null;
  }
}
