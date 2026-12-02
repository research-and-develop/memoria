import { describe, expect, it } from 'vitest';

import { editKey, matchEdits, MAX_CANDIDATES } from './editMatch';

describe('editKey (plan p05 T5.12, open question 20)', () => {
  it.each([
    ['IMG_0042.jpg', 'img_0042'],
    ['IMG_0042.JPG', 'img_0042'],
    ['IMG_0042-edit.jpg', 'img_0042'],
    ['IMG_0042-Edited.tif.jpg', 'img_0042-edited.tif'],
    ['IMG_0042_edited.png', 'img_0042'],
    ['IMG_0042 Edit.webp', 'img_0042'],
    ['IMG_0042 edited.jpg', 'img_0042'],
    ['IMG_0042-edit-edit.jpg', 'img_0042-edit'],
    ['IMG_0042-2.jpg', 'img_0042-2'],
    ['IMG_0042-editing.jpg', 'img_0042-editing'],
    ['credit.jpg', 'credit'],
    ['edit.jpg', 'edit'],
    ['.hidden', '.hidden'],
    ['noextension', 'noextension'],
    ['Café.jpg', 'café'],
    ['  IMG_7.JPG  ', 'img_7'],
  ])('%j → %j', (name, key) => {
    expect(editKey(name)).toBe(key);
  });
});

describe('matchEdits', () => {
  const photos = [
    { id: 'a', filename: 'IMG_0001.jpg' },
    { id: 'b', filename: 'IMG_0002.JPG' },
    { id: 'c', filename: 'IMG_0002.png' },
    { id: 'd', filename: 'Café.jpg' },
  ];

  it('one photo → a match; two with one key → candidates; none → none; a virtual copy → none', () => {
    expect(matchEdits(['IMG_0001-edit.jpg', 'img_0002_edited.jpg', 'IMG_0009.jpg', 'IMG_0001-2.jpg', 'Café Edited.jpg'], photos)).toEqual([
      { name: 'IMG_0001-edit.jpg', photo: photos[0] },
      { name: 'img_0002_edited.jpg', candidates: [photos[1], photos[2]] },
      { name: 'IMG_0009.jpg', none: true },
      { name: 'IMG_0001-2.jpg', none: true },
      { name: 'Café Edited.jpg', photo: photos[3] },
    ]);
  });

  it('keeps the order of the names, and caps the candidates', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ id: String(i), filename: i % 2 ? 'X.jpg' : 'x.png' }));
    const [match] = matchEdits(['x-edit.jpg'], many);
    expect('candidates' in match! && match.candidates).toHaveLength(MAX_CANDIDATES);
    expect(matchEdits([], photos)).toEqual([]);
  });
});
