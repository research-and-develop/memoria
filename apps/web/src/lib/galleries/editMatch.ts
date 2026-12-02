/**
 * Matching edited files to the photos they replace (plan p05 M5, T5.12, open question 20). PURE and
 * IMPORT-FREE: the route answers with it and the dialog shows its answer.
 *
 * `editKey`: Unicode NFC, lower case, the extension removed, then ONE trailing `-edit`, `-edited`,
 * `_edit`, `_edited`, ` edit` or ` edited` removed. Nothing else: Lightroom's virtual copies (`-2`) are
 * not matched automatically (a `-2` can be another shot in some cameras' numbering, and a wrong match
 * silently replaces the wrong photo); they go to *pick one* or *no match*.
 */

const EDIT_SUFFIX = /(?:[-_ ]edit(?:ed)?)$/;

export function editKey(filename: string): string {
  const lower = filename.normalize('NFC').toLowerCase().trim();
  const dot = lower.lastIndexOf('.');
  const stem = dot > 0 ? lower.slice(0, dot) : lower;
  return stem.replace(EDIT_SUFFIX, '');
}

export type MatchablePhoto = { id: string; filename: string };

export type EditMatch<P extends MatchablePhoto> =
  | { name: string; photo: P }
  | { name: string; candidates: P[] }
  | { name: string; none: true };

/** Candidates offered for one name at most (a gallery with many same-named files from two cameras). */
export const MAX_CANDIDATES = 20;

/**
 * Each name, in order: the one photo with its key; else the photos sharing the key (`candidates`, to
 * pick from); else none. A name never matches by anything looser than the key.
 */
export function matchEdits<P extends MatchablePhoto>(names: readonly string[], photos: readonly P[]): EditMatch<P>[] {
  const byKey = new Map<string, P[]>();
  for (const photo of photos) {
    const key = editKey(photo.filename);
    const list = byKey.get(key);
    if (list) list.push(photo);
    else byKey.set(key, [photo]);
  }
  return names.map((name) => {
    const found = byKey.get(editKey(name)) ?? [];
    if (found.length === 1) return { name, photo: found[0]! };
    if (found.length > 1) return { name, candidates: found.slice(0, MAX_CANDIDATES) };
    return { name, none: true };
  });
}
