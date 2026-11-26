/**
 * The grid's selection (plan p05 T5.13, Open question 16e). Pure.
 *
 * A click selects or clears one photo and becomes the anchor; a Shift-click gives every selectable
 * photo between the anchor and the clicked one (both included, in the loaded order) the clicked
 * photo's new state. Without an anchor still on screen, a Shift-click is a plain click.
 */
export function clickSelection(input: {
  /** The loaded photos in grid order; `selectable` = ready (only ready photos have a checkbox). */
  order: readonly { id: string; selectable: boolean }[];
  selected: ReadonlySet<string>;
  anchor: string | null;
  id: string;
  shift: boolean;
}): Set<string> {
  const { order, selected, anchor, id, shift } = input;
  const next = new Set(selected);
  const select = !selected.has(id);
  const to = order.findIndex((p) => p.id === id);
  const from = shift && anchor !== null ? order.findIndex((p) => p.id === anchor) : -1;
  if (from < 0 || to < 0) {
    if (select) next.add(id);
    else next.delete(id);
    return next;
  }
  for (const p of order.slice(Math.min(from, to), Math.max(from, to) + 1)) {
    if (!p.selectable) continue;
    if (select) next.add(p.id);
    else next.delete(p.id);
  }
  return next;
}
