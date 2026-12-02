import { describe, expect, it } from 'vitest';

import { DOWNLOAD_MAX_BYTES, decodeCursor, downloadFileName, encodeCursor, parseDownloadRequest } from './downloadRequest';

/** The body of `POST /g/<slug>/download` (plan p09 D9.5): exact keys, lower-case ids, an opaque cursor. */
const ACTION = '0b9e6d3c-1f2a-4b5c-8d7e-9f0a1b2c3d4e';
const PHOTO = '9d070500-0000-4000-8000-000000000001';
const SET = '5e700000-0000-4000-8000-000000000001';
const OTHER_SET = '5e700000-0000-4000-8000-000000000002';
const body = (over: Record<string, unknown>) => JSON.stringify({ action: ACTION, size: 'full', ...over });

describe('parseDownloadRequest', () => {
  it.each([
    ['one photo', body({ kind: 'single', photoIds: [PHOTO] }), { action: ACTION, kind: 'single', size: 'full', photoId: PHOTO }],
    ['a set, first page', body({ kind: 'set', setId: SET }), { action: ACTION, kind: 'set', size: 'full', setId: SET, cursor: null }],
    ['a set, cursor null', body({ kind: 'set', setId: SET, cursor: null }), { action: ACTION, kind: 'set', size: 'full', setId: SET, cursor: null }],
    [
      'a set, next page',
      body({ kind: 'set', setId: SET, cursor: encodeCursor({ setId: SET, afterSortKey: 'img_0042' }) }),
      { action: ACTION, kind: 'set', size: 'full', setId: SET, cursor: { setId: SET, afterSortKey: 'img_0042' } },
    ],
    ['the whole gallery, web size', body({ kind: 'all', size: 'web' }), { action: ACTION, kind: 'all', size: 'web', cursor: null }],
    ['my favourites (T9.6)', body({ kind: 'favourites' }), { action: ACTION, kind: 'favourites', size: 'full', cursor: null }],
    [
      'my favourites, next page',
      body({ kind: 'favourites', cursor: encodeCursor({ setId: OTHER_SET, afterSortKey: 'k' }) }),
      { action: ACTION, kind: 'favourites', size: 'full', cursor: { setId: OTHER_SET, afterSortKey: 'k' } },
    ],
    [
      'the whole gallery, next page',
      body({ kind: 'all', cursor: encodeCursor({ setId: OTHER_SET, afterSortKey: '' }) }),
      { action: ACTION, kind: 'all', size: 'full', cursor: { setId: OTHER_SET, afterSortKey: '' } },
    ],
  ])('accepts %s', (_label, text, request) => {
    expect(parseDownloadRequest(text)).toEqual({ ok: true, request });
  });

  it.each([
    ['not JSON', '{'],
    ['an array', '[]'],
    ['no action', JSON.stringify({ kind: 'single', size: 'full', photoIds: [PHOTO] })],
    ['an action that is not a v4 uuid', body({ action: '9d070500-0000-1000-8000-000000000001', kind: 'single', photoIds: [PHOTO] })],
    ['an upper-case action', body({ action: ACTION.toUpperCase(), kind: 'single', photoIds: [PHOTO] })],
    ['no size', JSON.stringify({ action: ACTION, kind: 'all' })],
    ['an unknown size', body({ kind: 'all', size: 'original' })],
    ['an unknown kind', body({ kind: 'everything' })],
    ['favourites with photo ids (the server reads the list)', body({ kind: 'favourites', photoIds: [PHOTO] })],
    ['favourites with a set', body({ kind: 'favourites', setId: SET })],
    ['single: two photos', body({ kind: 'single', photoIds: [PHOTO, PHOTO] })],
    ['single: no photo', body({ kind: 'single', photoIds: [] })],
    ['single: an upper-case id', body({ kind: 'single', photoIds: [PHOTO.toUpperCase()] })],
    ['single: an extra key', body({ kind: 'single', photoIds: [PHOTO], setId: SET })],
    ['set: no set', body({ kind: 'set' })],
    ['set: a cursor of another set', body({ kind: 'set', setId: SET, cursor: encodeCursor({ setId: OTHER_SET, afterSortKey: 'a' }) })],
    ['set: a forged cursor', body({ kind: 'set', setId: SET, cursor: 'not a cursor!' })],
    ['all: a set id', body({ kind: 'all', setId: SET })],
    ['all: photo ids', body({ kind: 'all', photoIds: [PHOTO] })],
    ['all: a cursor that is not base64url', body({ kind: 'all', cursor: '***' })],
    ['too large', body({ kind: 'all', pad: 'x'.repeat(DOWNLOAD_MAX_BYTES) })],
  ])('refuses %s (400, nothing written)', (_label, text) => {
    expect(parseDownloadRequest(text).ok).toBe(false);
  });
});

describe('the cursor', () => {
  it.each([
    ['ascii', 'img_0001.jpg'],
    ['empty (a set from its start)', ''],
    ['a bar inside the key', 'a|b|c'],
    ['unicode', '2026-10-03~ñandú'],
  ])('round-trips %s', (_label, afterSortKey) => {
    const cursor = { setId: SET, afterSortKey };
    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
  });

  it.each([
    ['no bar', btoa(SET)],
    ['a bad set id', btoa('nope|a')],
    ['a key longer than any sort_key', encodeCursor({ setId: SET, afterSortKey: 'x'.repeat(201) })],
    ['not UTF-8', btoa('ÿþ|')],
    ['a number', 42],
    ['empty', ''],
  ])('refuses %s', (_label, value) => {
    expect(decodeCursor(value)).toBeNull();
  });
});

describe('downloadFileName', () => {
  it.each([
    [{ filename: 'IMG_0001.jpg', ext: 'webp' }, 'full', 'IMG_0001.jpg'],
    [{ filename: 'IMG_0001.jpg', ext: 'webp' }, 'web', 'IMG_0001-web.webp'],
    [{ filename: 'Maria & Jonas.final.PNG', ext: 'jpg' }, 'web', 'Maria & Jonas.final-web.jpg'],
    [{ filename: 'noextension', ext: 'webp' }, 'web', 'noextension-web.webp'],
    [{ filename: '.hidden', ext: 'webp' }, 'web', '.hidden-web.webp'],
    [{ filename: 'a/b\\c.jpg', ext: 'webp' }, 'full', 'abc.jpg'],
    [{ filename: 'evil‮gpj.exe', ext: 'webp' }, 'full', 'evilgpj.exe'],
    [{ filename: 'tab\there.jpg', ext: 'webp' }, 'full', 'tabhere.jpg'],
    [{ filename: '\u0007', ext: 'webp' }, 'full', 'photo'],
    [{ filename: 'été.jpg', ext: 'webp' }, 'full', 'été.jpg'],
  ] as const)('%j at %s → %s', (photo, size, name) => {
    expect(downloadFileName(photo, size)).toBe(name);
  });
});
