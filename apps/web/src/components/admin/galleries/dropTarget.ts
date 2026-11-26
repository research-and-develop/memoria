/**
 * Where a drop or a keyboard move puts the moving photos (plan p05 T5.13, Open question 16c). Pure.
 * The answer is the order route's body: the moving ids in their current order, gathered as a block,
 * and the two photos they go between, or `toEnd`.
 */
export type Placement = { ids: string[]; after: string | null; before: string | null; toEnd?: true };

/**
 * The moving photos dropped into gap `gap` of the loaded order (0 = before the first photo,
 * `order.length` = after the last). Null when nothing would change, or when the gap is past the last
 * loaded photo while more pages exist (the photo after it is not on screen).
 */
export function dropAt(order: readonly string[], moving: ReadonlySet<string>, gap: number, more: boolean): Placement | null {
  const ids = order.filter((id) => moving.has(id));
  if (ids.length === 0) return null;
  const rest = order.filter((id) => !moving.has(id));
  const at = order.slice(0, gap).filter((id) => !moving.has(id)).length;
  const after = at > 0 ? rest[at - 1]! : null;
  const before = at < rest.length ? rest[at]! : null;
  if (before === null && more) return null;
  const next = [...rest.slice(0, at), ...ids, ...rest.slice(at)];
  if (next.every((id, i) => id === order[i])) return null;
  return { ids, after, before };
}

/** The bulk bar's keyboard path: one place earlier or later (as a block), to the start, to the end. */
export function keyboardMoves(order: readonly string[], selected: ReadonlySet<string>, more: boolean): Record<'earlier' | 'later' | 'start' | 'end', Placement | null> {
  const first = order.findIndex((id) => selected.has(id));
  if (first < 0) return { earlier: null, later: null, start: null, end: null };
  const lastIndex = (list: readonly string[], test: (id: string) => boolean) => {
    for (let i = list.length - 1; i >= 0; i--) if (test(list[i]!)) return i;
    return -1;
  };
  const last = lastIndex(order, (id) => selected.has(id));
  const previous = lastIndex(order.slice(0, first), (id) => !selected.has(id));
  const nextIndex = order.findIndex((id, i) => i > last && !selected.has(id));
  const ids = order.filter((id) => selected.has(id));
  return {
    earlier: previous < 0 ? null : dropAt(order, selected, previous, more),
    later: nextIndex < 0 ? null : dropAt(order, selected, nextIndex + 1, more),
    start: dropAt(order, selected, 0, more),
    // With more pages the server finds the last photo; without, the loaded order says it.
    end: more ? { ids, after: null, before: null, toEnd: true } : dropAt(order, selected, order.length, false),
  };
}
