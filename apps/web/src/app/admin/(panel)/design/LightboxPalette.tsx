import { Button } from '@repo/ui/button';
import { Display, Text } from '@repo/ui/typography';

/**
 * The lightbox palette (theme/gallery.mjs `lightbox`, plan p06 T6.7) painted by its real attribute,
 * with the controls a lightbox puts over a photo (`scrim` buttons), and the cover's title on a light
 * and a dark stand-in photo with the photo text shadow (`text-shadow-photo`).
 */
export function LightboxPalette() {
  return (
    <div className="flex flex-col gap-6">
      <div data-gallery-theme="lightbox" className="flex flex-col gap-4 rounded-card bg-ground p-4 text-ink">
        <div className="flex items-center justify-between gap-3">
          <Text size="body-sm" tone="muted" className="tabular-nums">
            12 / 148
          </Text>
          <Button variant="scrim" size="icon" aria-label="Close" pill>
            ✕
          </Button>
        </div>
        <div className="relative grid h-40 place-items-center rounded-control bg-ink-2">
          <Button variant="scrim" size="icon" aria-label="Previous photo" pill className="absolute left-2">
            ‹
          </Button>
          <Button variant="scrim" size="icon" aria-label="Next photo" pill className="absolute right-2">
            ›
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" size="sm">
            Primary
          </Button>
          <Button variant="secondary" size="sm">
            Secondary
          </Button>
          <Button variant="ghost" size="sm">
            Ghost
          </Button>
          <span className="rounded-full bg-accent-tint px-2 py-0.5 text-caption font-medium text-accent-ink">Accent on its tint</span>
          <Text size="body-sm" tone="ink2">
            Soft text
          </Text>
          <Text size="body-sm" tone="muted">
            Muted text
          </Text>
        </div>
        <div className="flex flex-wrap gap-2">
          {['bg-ground', 'bg-surface', 'bg-ink', 'bg-ink-2', 'bg-ink-muted', 'bg-line', 'bg-accent'].map((c) => (
            <span key={c} className="flex items-center gap-1.5">
              <span aria-hidden className={`size-5 rounded-full border border-line-control ${c}`} />
              <Text size="caption" tone="muted">
                {c.slice(3)}
              </Text>
            </span>
          ))}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {(['bg-wash', 'bg-ink-2'] as const).map((photo) => (
          <div key={photo} className={`flex h-36 flex-col justify-end gap-1 rounded-card p-4 ${photo}`}>
            <Text size="caption" weight="semibold" className="uppercase text-scrim-ink text-shadow-photo">
              14 September 2026
            </Text>
            <Display size="md" as="p" className="text-scrim-ink text-shadow-photo">
              Maria &amp; Jonas
            </Display>
          </div>
        ))}
      </div>
    </div>
  );
}
