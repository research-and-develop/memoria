import { describe, expect, it } from 'vitest';
import { archiveName, cleanSegment, NAME_MAX_BYTES, ZipNamer } from './zipNames';

const bytes = (s: string) => new TextEncoder().encode(s).length;

describe('cleanSegment', () => {
  it.each([
    ['IMG_0001.jpg', 'IMG_0001.jpg'],
    ['a/b.jpg', 'a_b.jpg'],
    ['a\\b.jpg', 'a_b.jpg'],
    ['../../etc/passwd', '.._.._etc_passwd'],
    ['..', 'photo'],
    ['.', 'photo'],
    ['', 'photo'],
    ['   ', 'photo'],
    ['what?.jpg', 'what_.jpg'],
    ['a:b*c"d<e>f|g.jpg', 'a_b_c_d_e_f_g.jpg'],
    ['tab\there.jpg', 'tabhere.jpg'],
    ['new\nline.jpg', 'newline.jpg'],
    ['evil‮gpj.exe', 'evilgpj.exe'],
    ['zero​width.jpg', 'zerowidth.jpg'],
    ['CON', '_CON'],
    ['con.jpg', '_con.jpg'],
    ['nul.txt', '_nul.txt'],
    ['LPT1.png', '_LPT1.png'],
    ['COM9', '_COM9'],
    ['console.jpg', 'console.jpg'],
    ['photo.jpg.', 'photo.jpg'],
    ['photo.jpg  ', 'photo.jpg'],
    ['photo .jpg', 'photo .jpg'],
    ['  spaced   out  .jpg', 'spaced out .jpg'],
    ['été.jpg', 'été.jpg'],
  ])('%j → %j', (input, expected) => {
    expect(cleanSegment(input, 'photo')).toBe(expected);
  });

  it('keeps a name within 255 bytes of UTF-8 and keeps its extension', () => {
    const long = `${'é'.repeat(300)}.jpeg`;
    const out = cleanSegment(long, 'photo');
    expect(bytes(out)).toBeLessThanOrEqual(NAME_MAX_BYTES);
    expect(out.endsWith('é.jpeg')).toBe(true);
  });

  it('never cuts a code point in half', () => {
    const out = cleanSegment('😀'.repeat(100), 'photo');
    expect(bytes(out)).toBeLessThanOrEqual(NAME_MAX_BYTES);
    expect([...out].every((ch) => ch === '😀')).toBe(true);
  });
});

describe('ZipNamer', () => {
  it('renames repeats in one folder (2), (3), case-insensitively', () => {
    const z = new ZipNamer();
    expect(['a.jpg', 'a.jpg', 'A.JPG', 'b.jpg', 'a.jpg'].map((n) => z.entry(null, n))).toEqual(['a.jpg', 'a (2).jpg', 'A (3).JPG', 'b.jpg', 'a (4).jpg']);
  });

  it('skips a candidate a real file already took', () => {
    const z = new ZipNamer();
    expect(['a (2).jpg', 'a.jpg', 'a.jpg'].map((n) => z.entry(null, n))).toEqual(['a (2).jpg', 'a.jpg', 'a (3).jpg']);
  });

  it('separates the sets of Download all into folders, so names repeat across them freely', () => {
    const z = new ZipNamer();
    const ceremony = z.folder('s1', 'Ceremony');
    const party = z.folder('s2', 'Party');
    expect([z.entry(ceremony, 'IMG_1.jpg'), z.entry(party, 'IMG_1.jpg'), z.entry(ceremony, 'IMG_1.jpg')]).toEqual([
      'Ceremony/IMG_1.jpg',
      'Party/IMG_1.jpg',
      'Ceremony/IMG_1 (2).jpg',
    ]);
  });

  it('names a folder once per set; two sets with one title get (2); a bad title is cleaned', () => {
    const z = new ZipNamer();
    expect([z.folder('s1', 'Portraits'), z.folder('s2', 'portraits'), z.folder('s1', 'ignored'), z.folder('s3', 'a/b'), z.folder('s4', '..')]).toEqual([
      'Portraits',
      'portraits (2)',
      'Portraits',
      'a_b',
      'Photos',
    ]);
  });

  it('keeps a renamed repeat within 255 bytes, cutting the stem, not the suffix', () => {
    const z = new ZipNamer();
    const name = `${'x'.repeat(260)}.jpg`;
    z.entry(null, name);
    const second = z.entry(null, name);
    expect(bytes(second)).toBeLessThanOrEqual(NAME_MAX_BYTES);
    expect(second.endsWith(' (2).jpg')).toBe(true);
  });

  it('a file without an extension gets the suffix at the end', () => {
    const z = new ZipNamer();
    expect([z.entry(null, 'README'), z.entry(null, 'README')]).toEqual(['README', 'README (2)']);
  });
});

describe('archiveName', () => {
  it.each([
    [{ galleryTitle: 'Anna & Tom', setTitle: 'Ceremony', part: null }, 'Anna & Tom - Ceremony.zip'],
    [{ galleryTitle: 'Anna & Tom', setTitle: null, part: null }, 'Anna & Tom.zip'],
    [{ galleryTitle: 'Anna & Tom', setTitle: 'Ceremony', part: 2 }, 'Anna & Tom - Ceremony - Part 2.zip'],
    [{ galleryTitle: 'Anna & Tom', setTitle: null, part: 1 }, 'Anna & Tom - Part 1.zip'],
    [{ galleryTitle: 'Smith/Jones: 2026', setTitle: 'Day‮1', part: null }, 'Smith_Jones_ 2026 - Day1.zip'],
    [{ galleryTitle: '', setTitle: '', part: null }, 'Gallery - Photos.zip'],
    [{ galleryTitle: 'CON', setTitle: null, part: null }, '_CON.zip'],
  ])('%j → %j', (input, expected) => {
    expect(archiveName(input)).toBe(expected);
  });

  it('stays within 255 bytes and keeps the part and .zip', () => {
    const out = archiveName({ galleryTitle: 'ü'.repeat(120), setTitle: 'ß'.repeat(120), part: 12 });
    expect(bytes(out)).toBeLessThanOrEqual(NAME_MAX_BYTES);
    expect(out.endsWith(' - Part 12.zip')).toBe(true);
  });
});
