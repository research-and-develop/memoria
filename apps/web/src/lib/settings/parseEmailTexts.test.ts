import { describe, expect, it } from 'vitest';

import { EMAIL_TEXT_DEFAULTS, fillPlaceholders, parseEmailTexts } from './parseEmailTexts';

const ready = (fields: Record<string, unknown>) => ({ 'gallery.ready': fields });

describe('parseEmailTexts', () => {
  it.each([
    ['nothing', {}, EMAIL_TEXT_DEFAULTS],
    ['empty fields are the built-in words', ready({ subject: '  ', intro: '', signOff: null }), EMAIL_TEXT_DEFAULTS],
    [
      'texts, trimmed, Windows line breaks normalised',
      ready({ subject: ' {gallery} is ready ', intro: 'Dear {client},\r\n\r\nEnjoy!', signOff: 'Niko\n{studio}' }),
      { 'gallery.ready': { subject: '{gallery} is ready', intro: 'Dear {client},\n\nEnjoy!', signOff: 'Niko\n{studio}' } },
    ],
  ])('%s', (_label, input, expected) => {
    expect(parseEmailTexts(input)).toEqual({ ok: true, value: expected });
  });

  it.each([
    ['the client in the subject (D3.15)', ready({ subject: 'For {client}' }), 'gallery.ready.subject'],
    ['an unknown placeholder', ready({ intro: 'Hi {name}' }), 'gallery.ready.intro'],
    ['a two-line subject', ready({ subject: 'a\nb' }), 'gallery.ready.subject'],
    ['a bidi override', ready({ signOff: 'Niko' + String.fromCharCode(0x202e) }), 'gallery.ready.signOff'],
    ['too long', ready({ subject: 'x'.repeat(151) }), 'gallery.ready.subject'],
    ['not text', ready({ intro: 42 }), 'gallery.ready.intro'],
  ])('%s → refused on %s', (_label, input, field) => {
    expect(parseEmailTexts(input)).toMatchObject({ ok: false, field });
  });

  it('a stored text that no longer passes reads as the built-in one, the rest kept', () => {
    expect(parseEmailTexts(ready({ subject: 'For {client}', intro: 'Hi {client}' }), { stored: true })).toEqual({
      ok: true,
      value: { 'gallery.ready': { subject: null, intro: 'Hi {client}', signOff: null } },
    });
  });
});

describe('fillPlaceholders', () => {
  const values = { client: 'Maria', gallery: 'Maria & Jonas', studio: 'Northlight' };
  it.each([
    ['all three', 'Hello {client}, "{gallery}" from {studio}', 'Hello Maria, "Maria & Jonas" from Northlight'],
    ['markup stays text (the layout escapes it)', '<b>{client}</b>', '<b>Maria</b>'],
    ['a value that looks like a placeholder is not filled again', '{client}', '{gallery}'],
  ])('%s', (label, text, expected) => {
    expect(fillPlaceholders(text, label.startsWith('a value') ? { ...values, client: '{gallery}' } : values)).toBe(expected);
  });

  it('an empty name leaves no stray space before punctuation', () => {
    expect(fillPlaceholders('Hello {client},', { ...values, client: '' })).toBe('Hello,');
  });
});
