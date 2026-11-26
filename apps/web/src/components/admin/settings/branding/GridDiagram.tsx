import type { GridStyle } from '@/lib/settings/parseBrandingInput';

/** Six tiles per style: [column span out of 6, height in tile rows] for justified, heights for masonry. */
const JUSTIFIED: readonly (readonly number[])[] = [
  [2, 4],
  [4, 2, 2],
];
const MASONRY: readonly (readonly number[])[] = [
  [3, 2],
  [2, 3],
  [3, 2],
];

/**
 * A small drawing of a grid style (Settings → Branding: the grid choice and the preview). Decorative:
 * the choice is named by its label. `tone="photo"` paints the tiles like photos in a gallery scope.
 */
export function GridDiagram({ kind, tone = 'line' }: { kind: GridStyle; tone?: 'line' | 'photo' }) {
  const tile = tone === 'photo' ? 'bg-wash ring-1 ring-inset ring-line' : 'bg-line';
  // A card's preview has no width of its own (RadioCards: shrink-0): a fixed one; the gallery miniature fills.
  const box = tone === 'photo' ? 'w-full' : 'w-20';
  if (kind === 'square') {
    return (
      <span aria-hidden className={`grid grid-cols-3 gap-1 ${box}`}>
        {Array.from({ length: 6 }, (_, i) => (
          <span key={i} className={`aspect-square rounded-sm ${tile}`} />
        ))}
      </span>
    );
  }
  if (kind === 'justified') {
    return (
      <span aria-hidden className={`flex flex-col gap-1 ${box}`}>
        {JUSTIFIED.map((row, r) => (
          <span key={r} className="flex h-5 gap-1">
            {row.map((grow, i) => (
              <span key={i} className={`rounded-sm ${tile}`} style={{ flexGrow: grow }} />
            ))}
          </span>
        ))}
      </span>
    );
  }
  return (
    <span aria-hidden className={`grid grid-cols-3 gap-1 ${box}`}>
      {MASONRY.map((column, c) => (
        <span key={c} className="flex flex-col gap-1">
          {column.map((height, i) => (
            <span key={i} className={`rounded-sm ${tile}`} style={{ height: `${height * 0.375}rem` }} />
          ))}
        </span>
      ))}
    </span>
  );
}
