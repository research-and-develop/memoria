/**
 * The photographer's own words in client emails (plan p04 T4.10, D4.18): per client template an
 * optional subject, intro and sign-off, with placeholders. Pure and import-free: the route, the
 * form, the reader and the relay's templates share it.
 *
 * - Placeholders are `{client}`, `{gallery}` and `{studio}`, substituted as PLAIN TEXT (the layout
 *   escapes every value; nothing here is HTML). An unknown `{…}` is refused when typed.
 * - `{client}` never goes into a subject (D3.15: a typed name stays out of headers).
 * - Empty = the built-in text. Links are never text: the button links through `ctx.link`.
 */
export const CLIENT_EMAIL_TEMPLATES = ['gallery.ready'] as const;
export type ClientEmailTemplate = (typeof CLIENT_EMAIL_TEMPLATES)[number];

export const EMAIL_TEXT_FIELDS = ['subject', 'intro', 'signOff'] as const;
export type EmailTextField = (typeof EMAIL_TEXT_FIELDS)[number];

/** null = the built-in text. */
export type ClientEmailText = Record<EmailTextField, string | null>;
export type EmailTexts = Record<ClientEmailTemplate, ClientEmailText>;

export const PLACEHOLDERS = ['client', 'gallery', 'studio'] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];

export const EMAIL_TEXT_LIMITS: Record<EmailTextField, number> = { subject: 150, intro: 2000, signOff: 300 };

const NO_TEXT: ClientEmailText = Object.freeze({ subject: null, intro: null, signOff: null }) as ClientEmailText;
export const EMAIL_TEXT_DEFAULTS: EmailTexts = Object.freeze({ 'gallery.ready': NO_TEXT }) as EmailTexts;

/** Control and format characters (bidi overrides, zero-width): never in an email's words. Tabs and
 * line breaks are allowed in the intro and the sign-off. */
const INVISIBLE_RE = /[\p{Cf}\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u;
const PLACEHOLDER_RE = /\{([^{}]*)\}/g;

export type EmailTextsParse = { ok: true; value: EmailTexts } | { ok: false; field: string; message: string };

function parseText(value: unknown, field: EmailTextField): { ok: true; value: string | null } | { ok: false; message: string } {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false, message: 'Enter text, or leave it empty for the built-in words.' };
  const text = value.normalize('NFC').replace(/\r\n?/g, '\n').trim();
  if (!text) return { ok: true, value: null };
  if ([...text].length > EMAIL_TEXT_LIMITS[field]) return { ok: false, message: `Keep it to ${EMAIL_TEXT_LIMITS[field]} characters.` };
  if (INVISIBLE_RE.test(text)) return { ok: false, message: 'Remove the invisible or control characters.' };
  if (field === 'subject' && text.includes('\n')) return { ok: false, message: 'A subject is one line.' };
  for (const match of text.matchAll(PLACEHOLDER_RE)) {
    const name = match[1] ?? '';
    if (!(PLACEHOLDERS as readonly string[]).includes(name)) return { ok: false, message: `Unknown placeholder {${name}}. Use {client}, {gallery} or {studio}.` };
    if (field === 'subject' && name === 'client') return { ok: false, message: 'The client’s name cannot go in the subject.' };
  }
  return { ok: true, value: text };
}

/**
 * The saved texts. `stored`: a saved row is being read, and a text that no longer passes reads as the
 * built-in one (an email is never blocked by its words); typed input with one is refused on its field
 * (`gallery.ready.intro`).
 */
export function parseEmailTexts(body: unknown, opts: { stored?: boolean } = {}): EmailTextsParse {
  const input = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const texts = { ...EMAIL_TEXT_DEFAULTS };
  for (const template of CLIENT_EMAIL_TEMPLATES) {
    const raw = input[template];
    const fields = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    const text: ClientEmailText = { ...NO_TEXT };
    for (const field of EMAIL_TEXT_FIELDS) {
      const parsed = parseText(fields[field], field);
      if (parsed.ok) text[field] = parsed.value;
      else if (!opts.stored) return { ok: false, field: `${template}.${field}`, message: parsed.message };
    }
    texts[template] = text;
  }
  return { ok: true, value: texts };
}

/** A text with its placeholders filled in as plain text; a space left before punctuation by an empty
 * value is dropped ("Hello {client}," without a name → "Hello,"). */
export function fillPlaceholders(text: string, values: Record<Placeholder, string>): string {
  return text
    .replace(PLACEHOLDER_RE, (whole, name: string) => ((PLACEHOLDERS as readonly string[]).includes(name) ? values[name as Placeholder] : whole))
    .replace(/[ \t]+([,.!?;:])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}
