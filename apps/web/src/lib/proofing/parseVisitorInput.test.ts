import { describe, expect, it } from 'vitest';

import { identityComplete, parseVisitorIdentity, parseVisitorInput, type IdentifyMode } from './parseVisitorInput';

const sixty = 'a'.repeat(60);

describe('parseVisitorIdentity (plan p07 D7.3, D7.23)', () => {
  it.each<[string, IdentifyMode, unknown, unknown]>([
    // none: nothing is asked; whatever came is ignored
    ['none: nothing', 'none', {}, { name: null, email: null }],
    ['none: a name sent anyway is dropped', 'none', { name: 'Maria', email: 'm@example.com' }, { name: null, email: null }],
    // name: required name, optional email
    ['name: a name', 'name', { name: 'Maria' }, { name: 'Maria', email: null }],
    ['name: a name and an email (domain lower-cased)', 'name', { name: 'Maria', email: ' Maria@Example.COM ' }, { name: 'Maria', email: 'Maria@example.com' }],
    ['name: trimmed, control and bidi characters removed', 'name', { name: '  Ma‮ria\u0000 ​' }, { name: 'Maria', email: null }],
    ['name: NFC', 'name', { name: 'Zoé' }, { name: 'Zoé', email: null }],
    ['name: 60 characters', 'name', { name: sixty }, { name: sixty, email: null }],
    ['name: 60 astral characters count as 60', 'name', { name: '😀'.repeat(60) }, { name: '😀'.repeat(60), email: null }],
    ['name: an empty email is none', 'name', { name: 'Maria', email: '  ' }, { name: 'Maria', email: null }],
    // email: required email, optional name
    ['email: an email', 'email', { email: 'm@example.com' }, { name: null, email: 'm@example.com' }],
    ['email: with a name', 'email', { email: 'm@example.com', name: 'Maria' }, { name: 'Maria', email: 'm@example.com' }],
    // either: one box
    ['either: an email', 'either', { contact: 'm@example.com' }, { name: null, email: 'm@example.com' }],
    ['either: a name', 'either', { contact: ' Maria ' }, { name: 'Maria', email: null }],
    ['either: name/email fields are not read', 'either', { contact: 'Maria', email: 'x@example.com' }, { name: 'Maria', email: null }],
  ])('%s', (_label, mode, raw, expected) => {
    expect(parseVisitorIdentity(raw, mode)).toEqual({ ok: true, value: expected });
  });

  it.each<[string, IdentifyMode, unknown, { field: string; code: string }]>([
    ['name: missing', 'name', {}, { field: 'name', code: 'INVALID_PARAMS' }],
    ['name: only invisible characters', 'name', { name: '​‮ ' }, { field: 'name', code: 'INVALID_PARAMS' }],
    ['name: 61 characters', 'name', { name: `${sixty}b` }, { field: 'name', code: 'INVALID_PARAMS' }],
    ['name: not a string', 'name', { name: 42 }, { field: 'name', code: 'INVALID_PARAMS' }],
    ['name: a bad optional email', 'name', { name: 'Maria', email: 'not-an-email' }, { field: 'email', code: 'INVALID_EMAIL' }],
    ['email: missing', 'email', { name: 'Maria' }, { field: 'email', code: 'INVALID_PARAMS' }],
    ['email: bad', 'email', { email: 'm@localhost' }, { field: 'email', code: 'INVALID_EMAIL' }],
    ['email: a header break', 'email', { email: 'm@example.com\r\nBcc: x@example.com' }, { field: 'email', code: 'INVALID_EMAIL' }],
    ['email: an optional name too long', 'email', { email: 'm@example.com', name: `${sixty}b` }, { field: 'name', code: 'INVALID_PARAMS' }],
    ['either: empty', 'either', { contact: ' ' }, { field: 'contact', code: 'INVALID_PARAMS' }],
    ['either: an @ that is no email', 'either', { contact: 'maria@' }, { field: 'contact', code: 'INVALID_EMAIL' }],
    ['either: a name too long', 'either', { contact: `${sixty}b` }, { field: 'contact', code: 'INVALID_PARAMS' }],
    ['not an object', 'name', 'Maria', { field: 'name', code: 'INVALID_PARAMS' }],
  ])('refuses %s', (_label, mode, raw, expected) => {
    expect(parseVisitorIdentity(raw, mode)).toMatchObject({ ok: false, ...expected });
  });
});

describe('parseVisitorInput', () => {
  it('adds the Turnstile token (empty when missing: the route refuses it)', () => {
    expect(parseVisitorInput({ name: 'Maria', turnstileToken: 'tok' }, 'name')).toEqual({ ok: true, value: { name: 'Maria', email: null, turnstileToken: 'tok' } });
    expect(parseVisitorInput({ turnstileToken: 7 }, 'none')).toEqual({ ok: true, value: { name: null, email: null, turnstileToken: '' } });
  });

  it('parses the identity first', () => {
    expect(parseVisitorInput({ turnstileToken: 'tok' }, 'name')).toMatchObject({ ok: false, field: 'name' });
  });
});

describe('identityComplete (D7.23: submit and downloads re-check)', () => {
  it.each<[IdentifyMode, { name: string | null; email: string | null }, boolean]>([
    ['none', { name: null, email: null }, true],
    ['name', { name: 'Maria', email: null }, true],
    ['name', { name: null, email: 'm@example.com' }, false],
    ['email', { name: 'Maria', email: null }, false],
    ['email', { name: null, email: 'm@example.com' }, true],
    ['either', { name: null, email: null }, false],
    ['either', { name: 'Maria', email: null }, true],
    ['either', { name: null, email: 'm@example.com' }, true],
  ])('%s with %j → %s', (mode, visitor, expected) => {
    expect(identityComplete(visitor, mode)).toBe(expected);
  });
});
