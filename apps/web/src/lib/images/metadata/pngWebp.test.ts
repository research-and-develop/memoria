import { createHash } from 'node:crypto';

import exifr from 'exifr';
import { describe, expect, it } from 'vitest';

import { base, buildTiff, cameraExif, concatBytes, containsBytes, pngChunk, pngText, pngWith, riffWebp, SECRETS, simpleWebp, ucs2, webpChunk, webpChunksOf } from '../fixtures';
import { parsePng, pngSize } from './png';
import { stripMetadata } from './strip';
import { VP8X_FLAGS, webpSize } from './webp';

const enc = (s: string) => new TextEncoder().encode(s);
const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const XMP =
  `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
  `<rdf:Description rdf:about="" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" photoshop:City="${SECRETS.xmp}"/></rdf:RDF></x:xmpmeta>`;
const TRAILER = 'TRAILER-Lozenets';
const RAW_PROFILE = 'RAWPROFILE-Mladost';

/** Everything a cleaned file must not contain: the EXIF fixture's free text (UTF-8 and UTF-16) and the other chunks' text. */
const NEEDLES: [string, string | Uint8Array][] = [
  ...(['description', 'userComment', 'owner', 'makerNote', 'xmp', 'comment'] as const).map((k) => [k, SECRETS[k]] as [string, string]),
  ...(['xpTitle', 'xpComment', 'xpAuthor', 'xpKeywords', 'xpSubject'] as const).map((k) => [k, ucs2(SECRETS[k]).subarray(0, -2)] as [string, Uint8Array]),
  ['raw profile', RAW_PROFILE],
  ['trailer', TRAILER],
];
const expectNoSecrets = (bytes: Uint8Array) => {
  for (const [name, needle] of NEEDLES) expect(containsBytes(bytes, needle), name).toBe(false);
};

function strip(bytes: Uint8Array, type: 'image/png' | 'image/webp') {
  const result = stripMetadata(bytes, type);
  if (!result.ok) throw new Error(`refused: ${result.reason} (${result.detail})`);
  return result;
}

type Parsed = Record<string, Record<string, unknown> | undefined>;
const parse = async (bytes: Uint8Array): Promise<Parsed> =>
  ((await exifr.parse(Buffer.from(bytes), { tiff: true, exif: true, gps: true, ifd1: true, xmp: true, icc: false, makerNote: true, userComment: true, mergeOutput: false })) ?? {}) as Parsed;

/** exifr finds the camera, the date and the copyright, and nothing that names a place. */
async function expectCleanExif(bytes: Uint8Array): Promise<void> {
  const parsed = await parse(bytes);
  expect(parsed.ifd0).toMatchObject({ Make: 'Canon', Model: 'Canon EOS R5', Artist: 'Ana Petrova', Copyright: '(c) Ana Petrova' });
  expect(parsed.exif).toMatchObject({ ISO: 400 });
  expect(parsed.gps).toBeUndefined();
  expect(parsed.ifd1).toBeUndefined();
  expect(parsed.xmp).toBeUndefined();
  expect(JSON.stringify(parsed)).not.toMatch(/GPS|latitude|longitude|City/i);
}

// ---------------------------------------------------------------- PNG

const pngTypes = (bytes: Uint8Array) => parsePng(bytes).map((c) => c.type);
const pngData = (bytes: Uint8Array, type: string) =>
  parsePng(bytes)
    .filter((c) => c.type === type)
    .map((c) => bytes.subarray(c.start + 8, c.end - 4));
const idat = (bytes: Uint8Array) => sha(concatBytes(...pngData(bytes, 'IDAT')));
const iTXtXmp = () => pngChunk('iTXt', concatBytes(latin1('XML:com.adobe.xmp\0\0\0\0\0'), enc(XMP)));
const pngOf = (...chunks: Uint8Array[]) => concatBytes(latin1('\x89PNG\r\n\x1a\n'), ...chunks);
const BASE_CHUNKS = parsePng(base.png()).map((c) => ({ type: c.type, raw: base.png().subarray(c.start, c.end) }));
const baseChunk = (type: string) => BASE_CHUNKS.filter((c) => c.type === type).map((c) => c.raw);
const [IHDR, IEND] = [baseChunk('IHDR')[0]!, baseChunk('IEND')[0]!];
const corrupt = (bytes: Uint8Array, at: number) => {
  bytes[at] = (bytes[at] ?? 0) ^ 0xff;
  return bytes;
};

/** A PNG the way an editor or a phone writes one: EXIF with GPS, XMP, text, a raw profile, a timestamp, private chunks, a trailer. */
function cameraPng(order: 'II' | 'MM' = 'II'): Uint8Array {
  const png = pngWith([
    pngChunk('eXIf', buildTiff(cameraExif({ order, orientation: 6 }))),
    iTXtXmp(),
    pngText('Comment', SECRETS.comment),
    pngChunk('zTXt', concatBytes(latin1('Raw profile type exif\0\0'), enc(RAW_PROFILE))),
    pngChunk('tIME', new Uint8Array([0x07, 0xea, 6, 14, 15, 42, 7])),
    pngChunk('caBX', enc(`c2pa ${SECRETS.vendor}`)),
    pngChunk('prVt', enc(SECRETS.vendor)),
  ]);
  return concatBytes(png, enc(TRAILER));
}

describe('the PNG fixture is what it claims (read by exifr)', () => {
  it('the camera PNG carries GPS, XMP and text', async () => {
    const input = cameraPng();
    const parsed = await parse(input);
    expect(parsed.gps?.latitude).toBeCloseTo(42.6917, 3);
    expect(parsed.photoshop?.City).toBe(SECRETS.xmp);
    expect(parsed.ifd0).toMatchObject({ ImageDescription: SECRETS.description, XPTitle: SECRETS.xpTitle });
    for (const [name, needle] of NEEDLES) expect(containsBytes(input, needle), name).toBe(true);
  });
});

describe('stripMetadata: PNG', () => {
  it.each(['II', 'MM'] as const)('a camera PNG (%s): only the image and the cleaned eXIf stay, every CRC valid, the pixels identical', async (order) => {
    const input = cameraPng(order);
    const { bytes, width, height, exif } = strip(input, 'image/png');
    expect(pngTypes(bytes)).toEqual(['IHDR', 'eXIf', ...pngTypes(base.png()).slice(1)]); // parsePng checks every CRC
    expect(bytes.subarray(-12)).toEqual(IEND); // nothing after IEND
    expect(idat(bytes)).toBe(idat(input));
    expect(pngData(bytes, 'eXIf')[0]).toHaveLength(pngData(input, 'eXIf')[0]!.length); // cleaned in place
    expectNoSecrets(bytes);
    expect(containsBytes(bytes, SECRETS.vendor)).toBe(false);
    await expectCleanExif(bytes);
    expect({ width, height }).toEqual({ width: 8, height: 6 });
    expect(exif).toMatchObject({ orientation: 6, takenAt: '2026-06-14T15:42:07', meta: { camera: 'Canon EOS R5', iso: 400 } });
  });

  it('colour, display and animation chunks are kept as they are; a text chunk among them is dropped', () => {
    const kept = [
      pngChunk('iCCP', latin1('sRGB\0\0xyz')),
      pngChunk('gAMA', new Uint8Array([0, 0, 0xb1, 0x8f])),
      pngChunk('cHRM', new Uint8Array(32)),
      pngChunk('sRGB', new Uint8Array([0])),
      pngChunk('sBIT', new Uint8Array([8, 8, 8, 8])),
      pngChunk('cICP', new Uint8Array([1, 13, 0, 1])),
      pngChunk('bKGD', new Uint8Array(6)),
      pngChunk('pHYs', new Uint8Array([0, 0, 0x0b, 0x13, 0, 0, 0x0b, 0x13, 1])),
      pngChunk('acTL', new Uint8Array([0, 0, 0, 1, 0, 0, 0, 0])),
      pngChunk('fcTL', new Uint8Array(26)),
    ];
    const input = pngWith([...kept.slice(0, 5), pngText('Title', SECRETS.comment), ...kept.slice(5)]);
    expect(strip(input, 'image/png').bytes).toEqual(pngWith(kept));
  });

  it('an eXIf behind "Exif\\0\\0" is cleaned and keeps its header', async () => {
    const input = pngWith([pngChunk('eXIf', concatBytes(latin1('Exif\0\0'), buildTiff(cameraExif())))]);
    const { bytes } = strip(input, 'image/png');
    const data = pngData(bytes, 'eXIf')[0]!;
    expect(String.fromCharCode(...data.subarray(0, 6))).toBe('Exif\0\0');
    expectNoSecrets(bytes);
    await expectCleanExif(data.subarray(6));
  });

  it.each([
    ['a second eXIf', pngWith([pngChunk('eXIf', buildTiff(cameraExif())), pngChunk('eXIf', buildTiff(cameraExif()))]), 'location'],
    ['an eXIf with SubIFDs', pngWith([pngChunk('eXIf', buildTiff({ ifd0: [{ tag: 0x014a, type: 4, value: [0] }] }))]), 'location'],
    ['an eXIf that is not a TIFF', pngWith([pngChunk('eXIf', enc('not a tiff at all'))]), 'location'],
    ['a bad CRC in IDAT', corrupt(base.png(), 45), 'unreadable'],
    ['a bad CRC on a chunk that would be dropped', corrupt(pngWith([pngText('Comment', 'xyz')]), 45), 'unreadable'],
    ['a truncated PNG', base.png().subarray(0, 60), 'unreadable'],
    ['a PNG without IEND', base.png().subarray(0, base.png().length - 12), 'unreadable'],
    ['an unknown critical chunk', pngWith([pngChunk('XYZW', new Uint8Array(4))]), 'unreadable'],
    ['no IDAT', pngOf(IHDR, IEND), 'unreadable'],
    ['IHDR not first', pngOf(pngChunk('gAMA', new Uint8Array(4)), IHDR, ...baseChunk('IDAT'), IEND), 'unreadable'],
    ['JPEG bytes called PNG', base.jpeg(), 'unreadable'],
  ] as const)('%s → %s', (_, input, reason) => {
    expect(stripMetadata(input, 'image/png')).toMatchObject({ ok: false, reason });
  });
});

// ---------------------------------------------------------------- WebP

const fourccs = (bytes: Uint8Array) => webpChunksOf(bytes).map(([c]) => c);
const webpData = (bytes: Uint8Array, fourcc: string) => webpChunksOf(bytes).find(([c]) => c === fourcc)?.[1];
const flagsOf = (bytes: Uint8Array) => webpData(bytes, 'VP8X')?.[0] ?? -1;

/** An extended WebP from a base's chunks plus `extra`, with VP8X `flags` OR-ed in. */
function extended(from: Uint8Array, extra: [string, Uint8Array][], flags = 0, trailing = new Uint8Array()): Uint8Array {
  const chunks = webpChunksOf(from).map(([c, d]) => [c, d.slice()] as [string, Uint8Array]);
  const vp8x = chunks.find(([c]) => c === 'VP8X')![1];
  vp8x[0] = (vp8x[0] ?? 0) | flags;
  return concatBytes(riffWebp([...chunks, ...extra].map(([c, d]) => webpChunk(c, d))), trailing);
}

/** The RIFF is whole: its size is the file's length − 8, and its chunks (padded) end exactly there. */
function expectWellFormed(bytes: Uint8Array): void {
  expect(new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true)).toBe(bytes.length - 8);
  const end = webpChunksOf(bytes).reduce((at, [, d]) => at + 8 + d.length + (d.length % 2), 12);
  expect(end).toBe(bytes.length);
}

describe('stripMetadata: WebP', () => {
  it.each(['II', 'MM'] as const)('an extended WebP (%s) with EXIF, XMP and a private chunk: EXIF cleaned, the rest dropped, flags and sizes right', async (order) => {
    const input = extended(
      base.webpLossy(),
      [
        ['EXIF', buildTiff(cameraExif({ order }))],
        ['XMP ', enc(XMP)],
        ['PRVT', enc(`${SECRETS.vendor}!`)], // odd size: padded
      ],
      VP8X_FLAGS.exif | VP8X_FLAGS.xmp,
      enc(TRAILER),
    );
    const { bytes, width, height, exif } = strip(input, 'image/webp');
    expect(fourccs(bytes)).toEqual(['VP8X', 'ICCP', 'VP8 ', 'EXIF']);
    expect(flagsOf(bytes)).toBe(flagsOf(base.webpLossy()) | VP8X_FLAGS.exif);
    expect(flagsOf(bytes) & VP8X_FLAGS.xmp).toBe(0);
    expectWellFormed(bytes);
    expect(sha(webpData(bytes, 'VP8 ')!)).toBe(sha(webpData(input, 'VP8 ')!));
    expect(webpData(bytes, 'ICCP')).toEqual(webpData(input, 'ICCP'));
    expectNoSecrets(bytes);
    expect(containsBytes(bytes, SECRETS.vendor)).toBe(false);
    await expectCleanExif(webpData(bytes, 'EXIF')!);
    expect({ width, height }).toEqual({ width: 8, height: 6 });
    expect(exif).toMatchObject({ takenAt: '2026-06-14T15:42:07', meta: { camera: 'Canon EOS R5', iso: 400 } });
  });

  it('an odd-size EXIF is padded, and a lossless WebP keeps its alpha flag and bitstream', async () => {
    const camera = buildTiff(cameraExif());
    const tiff = camera.length % 2 ? camera : concatBytes(camera, new Uint8Array(1));
    expect(tiff.length % 2).toBe(1);
    const input = extended(base.webpLossless(), [['XMP ', enc(`${XMP} `)], ['EXIF', tiff]], VP8X_FLAGS.exif | VP8X_FLAGS.xmp);
    const { bytes } = strip(input, 'image/webp');
    expectWellFormed(bytes);
    expect(webpData(bytes, 'EXIF')).toHaveLength(tiff.length);
    expect(flagsOf(bytes)).toBe(flagsOf(base.webpLossless()) | VP8X_FLAGS.exif);
    expect(flagsOf(bytes) & VP8X_FLAGS.alpha).toBe(VP8X_FLAGS.alpha);
    expect(webpData(bytes, 'VP8L')).toEqual(webpData(base.webpLossless(), 'VP8L'));
    await expectCleanExif(webpData(bytes, 'EXIF')!);
  });

  it('XMP alone: dropped and its flag cleared, which gives back the base file', () => {
    const { bytes, exif } = strip(extended(base.webpLossy(), [['XMP ', enc(XMP)]], VP8X_FLAGS.xmp), 'image/webp');
    expect(bytes).toEqual(base.webpLossy());
    expect(exif).toEqual({ orientation: 1, takenAt: null, meta: {} });
  });

  it('an animated WebP keeps ANIM and its frames, each frame without its unknown chunks', () => {
    const vp8 = webpData(base.webpLossy(), 'VP8 ')!;
    const frame = (extra: Uint8Array[]) => concatBytes(new Uint8Array(16), webpChunk('VP8 ', vp8), ...extra);
    const vp8x = webpData(base.webpLossy(), 'VP8X')!.slice();
    const anim = new Uint8Array(6);
    vp8x[0] = VP8X_FLAGS.animation | VP8X_FLAGS.xmp;
    const input = riffWebp([webpChunk('VP8X', vp8x), webpChunk('ANIM', anim), webpChunk('ANMF', frame([webpChunk('UNKN', enc(SECRETS.vendor))])), webpChunk('XMP ', enc(XMP))]);
    const { bytes } = strip(input, 'image/webp');
    vp8x[0] = VP8X_FLAGS.animation;
    expect(bytes).toEqual(riffWebp([webpChunk('VP8X', vp8x), webpChunk('ANIM', anim), webpChunk('ANMF', frame([]))]));
  });

  it('a simple WebP keeps only its image chunk', () => {
    const input = concatBytes(riffWebp([webpChunk('VP8 ', webpData(simpleWebp('lossy'), 'VP8 ')!), webpChunk('EXIF', buildTiff(cameraExif()))]), enc(TRAILER));
    const { bytes, exif } = strip(input, 'image/webp');
    expect(bytes).toEqual(simpleWebp('lossy'));
    expect(exif.takenAt).toBeNull();
  });

  const tooLong = () => {
    const b = base.webpLossy();
    new DataView(b.buffer).setUint32(16, 0xfff0, true); // the VP8X chunk's size
    return b;
  };
  it.each([
    ['a second EXIF', extended(base.webpLossy(), [['EXIF', buildTiff(cameraExif())], ['EXIF', buildTiff(cameraExif())]], VP8X_FLAGS.exif), 'location'],
    ['an EXIF that is not a TIFF', extended(base.webpLossy(), [['EXIF', enc('not a tiff')]], VP8X_FLAGS.exif), 'location'],
    ['a truncated WebP', base.webpLossy().subarray(0, 100), 'unreadable'],
    ['a chunk longer than the RIFF', tooLong(), 'unreadable'],
    ['VP8X without an image', riffWebp([webpChunk('VP8X', webpData(base.webpLossy(), 'VP8X')!), webpChunk('XMP ', enc(XMP))]), 'unreadable'],
    ['an unknown first chunk', riffWebp([webpChunk('JUNK', new Uint8Array(30)), webpChunk('VP8 ', webpData(base.webpLossy(), 'VP8 ')!)]), 'unreadable'],
    ['a frame without a bitstream', riffWebp([webpChunk('VP8X', webpData(base.webpLossy(), 'VP8X')!), webpChunk('ANMF', concatBytes(new Uint8Array(16), webpChunk('UNKN', new Uint8Array(2))))]), 'unreadable'],
    ['PNG bytes called WebP', base.png(), 'unreadable'],
  ] as const)('%s → %s', (_, input, reason) => {
    expect(stripMetadata(input, 'image/webp')).toMatchObject({ ok: false, reason });
  });
});

describe('nothing to remove: the same bytes back', () => {
  it.each([
    ['PNG', base.png(), 'image/png'],
    ['PNG with an ICC profile chunk', pngWith([pngChunk('iCCP', latin1('sRGB\0\0xyz'))]), 'image/png'],
    ['WebP lossy (VP8)', simpleWebp('lossy'), 'image/webp'],
    ['WebP lossless (VP8L)', simpleWebp('lossless'), 'image/webp'],
    ['WebP extended with ICC (VP8X)', base.webpLossy(), 'image/webp'],
    ['WebP extended lossless with alpha', base.webpLossless(), 'image/webp'],
  ] as const)('%s', (_, input, type) => {
    const result = stripMetadata(input, type);
    expect(result).toMatchObject({ ok: true, width: 8, height: 6, exif: { orientation: 1, takenAt: null, meta: {} } });
    expect(result.ok && result.bytes).toBe(input);
  });
});

describe('header sizes (read before decoding)', () => {
  it.each([
    ['PNG', pngSize(base.png())],
    ['VP8', webpSize(simpleWebp('lossy'))],
    ['VP8L', webpSize(simpleWebp('lossless'))],
    ['VP8X', webpSize(base.webpLossy())],
  ])('%s → 8 × 6', (_, size) => {
    expect(size).toEqual({ width: 8, height: 6 });
  });

  it('null for other bytes', () => {
    expect(pngSize(base.jpeg())).toBeNull();
    expect(webpSize(base.png())).toBeNull();
  });
});
