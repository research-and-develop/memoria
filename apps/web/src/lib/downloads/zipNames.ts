/**
 * The names in and of a browser ZIP (plan p09 D9.8, open question 9): pure, import-free (the browser
 * runs it). An archive is `<Gallery title> - <Set>.zip` (`<Gallery title>.zip` for Download all), with
 * ` - Part N` when it comes in parts. Inside, the photographer's filenames, in one folder per set for
 * Download all. Every segment is cleaned so that it unpacks on Windows, macOS and Linux alike, and a
 * name met twice in one folder becomes `name (2).jpg` (case-insensitively: Windows and macOS disks are).
 */

/** A file or folder name on disk: ≤ 255 bytes of UTF-8 (ext4, APFS, NTFS's 255 UTF-16 units fit too). */
export const NAME_MAX_BYTES = 255;

const INVISIBLE = /[\p{Cc}\p{Cf}]/gu;
/** Path separators and the characters Windows refuses in a name. */
const RESERVED_CHARS = /[/\\:*?"<>|]/g;
/** Windows' device names, with or without an extension (`nul.txt` is NUL too). */
const DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;
const EXT = /^(.+?)(\.[^.\s]{1,16})$/u;

const encoder = new TextEncoder();
const byteLength = (s: string) => encoder.encode(s).length;

/** The longest prefix of `s` (whole code points) that fits in `max` bytes of UTF-8. */
function fitBytes(s: string, max: number): string {
  if (byteLength(s) <= max) return s;
  let out = '';
  let used = 0;
  for (const ch of s) {
    const n = byteLength(ch);
    if (used + n > max) break;
    out += ch;
    used += n;
  }
  return out;
}

/** Split `photo.final.jpg` into `photo.final` and `.jpg`; a name without a usable extension has none. */
function splitExt(name: string): { stem: string; ext: string } {
  const m = EXT.exec(name);
  return m ? { stem: m[1] ?? name, ext: m[2] ?? '' } : { stem: name, ext: '' };
}

/** Windows drops trailing dots and spaces from a name, which would merge two entries. */
const trimEnd = (s: string) => s.replace(/[.\s]+$/u, '');

/** `stem + suffix + ext` within the byte limit, cut from the stem so the extension and the suffix stay. */
function compose(stem: string, suffix: string, ext: string): string {
  const room = NAME_MAX_BYTES - byteLength(suffix) - byteLength(ext);
  const cut = fitBytes(stem, Math.max(room, 1));
  return `${(cut === stem ? cut : trimEnd(cut)) || '_'}${suffix}${ext}`;
}

/**
 * One path segment (a filename, a folder, an archive name without `.zip`): NFC, no control, format or
 * bidi character, no separator or character Windows refuses, no trailing dot or space, not a device
 * name, not `.`/`..`, ≤ 255 bytes. `fallback` replaces a name that cleans to nothing.
 */
export function cleanSegment(name: string, fallback: string): string {
  const cleaned = trimEnd(name.normalize('NFC').replace(INVISIBLE, '').replace(RESERVED_CHARS, '_').replace(/\s+/gu, ' ').trim());
  const value = cleaned === '' || /^\.+$/u.test(cleaned) ? fallback : cleaned;
  const safe = DEVICE.test(value) ? `_${value}` : value;
  const { stem, ext } = splitExt(safe);
  return compose(stem, '', ext);
}

/** The key two names collide on: Windows and macOS compare names case-insensitively. */
const collisionKey = (s: string) => s.normalize('NFC').toLowerCase();

/**
 * Hands out unique entry paths for one archive. `folder(setId, title)` names a set's folder once (two
 * sets with one title get `Title` and `Title (2)`); `entry(folder, filename)` returns `folder/name` or
 * `name`, renaming a repeat `name (2).ext`, `name (3).ext`, … within that folder.
 */
export class ZipNamer {
  private readonly taken = new Map<string, Set<string>>();
  private readonly folders = new Map<string, string>();

  folder(setId: string, title: string): string {
    const known = this.folders.get(setId);
    if (known) return known;
    const name = this.unique('', cleanSegment(title, 'Photos'));
    this.folders.set(setId, name);
    return name;
  }

  entry(folder: string | null, filename: string): string {
    const name = this.unique(folder ?? '', cleanSegment(filename, 'photo'));
    return folder ? `${folder}/${name}` : name;
  }

  private unique(scope: string, name: string): string {
    let names = this.taken.get(scope);
    if (!names) this.taken.set(scope, (names = new Set()));
    const { stem, ext } = splitExt(name);
    let candidate = name;
    for (let n = 2; names.has(collisionKey(candidate)); n++) candidate = compose(stem, ` (${n})`, ext);
    names.add(collisionKey(candidate));
    return candidate;
  }
}

export type ArchiveNameInput = {
  galleryTitle: string;
  /** The set's title for Download set; null for Download all. */
  setTitle: string | null;
  /** 1-based; null when the ZIP is one file. */
  part: number | null;
};

/** `<Gallery title> - <Set>.zip`, `<Gallery title>.zip`, with ` - Part N` before `.zip` when parted. */
export function archiveName({ galleryTitle, setTitle, part }: ArchiveNameInput): string {
  const gallery = cleanSegment(galleryTitle, 'Gallery');
  const set = setTitle === null ? null : cleanSegment(setTitle, 'Photos');
  const suffix = `${part === null ? '' : ` - Part ${part}`}.zip`;
  const base = set === null ? gallery : `${gallery} - ${set}`;
  return `${trimEnd(fitBytes(base, NAME_MAX_BYTES - byteLength(suffix))) || 'Gallery'}${suffix}`;
}
