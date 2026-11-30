import { describe, expect, it } from 'vitest';

import { cleanNoteBody, NOTE_BODY_MAX, parseNoteInput, parseReplyInput } from './parseNoteInput';

const PHOTO = '9a11e700-0000-4000-8000-000000000001';
const VISITOR = '9a11e700-0000-4000-8000-000000000002';

describe('cleanNoteBody (plan p07 D7.14)', () => {
  it.each<[string, unknown, string | null]>([
    ['plain text', 'Brighter, please', 'Brighter, please'],
    ['trimmed', '  Brighter  ', 'Brighter'],
    ['CRLF and CR become line breaks, kept', 'One\r\nTwo\rThree', 'One\nTwo\nThree'],
    ['three or more line breaks fold to one blank line', 'One\n\n\n\nTwo', 'One\n\nTwo'],
    ['control, format and bidi characters dropped', 'Bri\u0000ght‮er​\u0007', 'Brighter'],
    ['NFC', 'Zoé', 'Zoé'],
    ['HTML stays text', '<b>bold</b>', '<b>bold</b>'],
    ['1000 characters', 'a'.repeat(NOTE_BODY_MAX), 'a'.repeat(NOTE_BODY_MAX)],
    ['1000 emoji count as 1000', '😀'.repeat(NOTE_BODY_MAX), '😀'.repeat(NOTE_BODY_MAX)],
    ['1001 characters', 'a'.repeat(NOTE_BODY_MAX + 1), null],
    ['blank', ' \n\t ', null],
    ['only invisible characters', '‮​', null],
    ['not text', 42, null],
  ])('%s', (_label, raw, expected) => {
    expect(cleanNoteBody(raw)).toBe(expected);
  });
});

describe('parseNoteInput / parseReplyInput', () => {
  it.each<[string, unknown, string | null]>([
    ['a note', { photoId: PHOTO, body: 'Hi' }, null],
    ['no photo', { body: 'Hi' }, 'photoId'],
    ['a photo id that is not one', { photoId: 'nope', body: 'Hi' }, 'photoId'],
    ['no body', { photoId: PHOTO }, 'body'],
    ['not an object', 'Hi', 'photoId'],
  ])('a visitor’s note: %s', (_label, raw, field) => {
    const parsed = parseNoteInput(raw);
    expect(parsed.ok ? null : parsed.field).toBe(field);
  });

  it.each<[string, unknown, string | null]>([
    ['a reply', { photoId: PHOTO, visitorId: VISITOR, body: 'Sure' }, null],
    ['no visitor', { photoId: PHOTO, body: 'Sure' }, 'visitorId'],
    ['a bad body before the visitor', { photoId: PHOTO, body: ' ' }, 'body'],
  ])('the studio’s reply: %s', (_label, raw, field) => {
    const parsed = parseReplyInput(raw);
    expect(parsed.ok ? null : parsed.field).toBe(field);
    if (parsed.ok) expect(parsed.value).toEqual({ photoId: PHOTO, visitorId: VISITOR, body: 'Sure' });
  });
});
