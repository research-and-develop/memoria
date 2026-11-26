'use client';

import type { DateZone } from '@repo/core/dates';
import { Button } from '@repo/ui/button';
import { formatDate, useDateZone } from '@repo/ui/date';
import { Display, Eyebrow, Text } from '@repo/ui/typography';

import type { ViewGallery } from '@/lib/edge/gallery/view';

import { displayUrl, type MediaRoot } from './media';

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A gallery's date (`shoot_date`, a calendar date `YYYY-MM-DD`) as "14 September 2026" in the studio's
 * locale (plan p04 T4.11: "14 септември 2026" in `bg-BG`). A calendar date has no time, so the time
 * zone cannot move it.
 */
export function galleryDate(date: string | null, zone: DateZone): string | null {
  return date && CALENDAR_DATE.test(date) ? formatDate(date, { style: 'dateLong', zone }) : null;
}

/**
 * The opening of a gallery (plan p06 T6.5): the cover's display copy full-bleed with the title in the
 * display face over it (white with the photo text shadow), the date, and *View gallery*, which
 * scrolls to the photos. Without a cover (or without a public media domain) it starts at the title.
 */
export function Cover({ gallery, media, onView }: { gallery: ViewGallery; media: MediaRoot; onView: () => void }) {
  const cover = gallery.cover;
  const src = cover ? displayUrl(media, gallery.id, cover) : null;
  const date = galleryDate(gallery.date, useDateZone());

  if (!cover || !src) {
    return (
      <header className="mx-auto flex max-w-content flex-col items-center gap-3 px-4 pb-8 pt-14 text-center sm:pt-20">
        {date ? (
          <Eyebrow as="p" className="text-eyebrow-lg">
            {date}
          </Eyebrow>
        ) : null}
        <Display size="lg" as="h1">
          {gallery.title}
        </Display>
      </header>
    );
  }

  return (
    <header className="relative flex h-[88svh] min-h-[26rem] items-end overflow-hidden" style={{ backgroundColor: cover.color }}>
      <img
        src={src}
        alt=""
        width={cover.w}
        height={cover.h}
        decoding="async"
        draggable={gallery.protect ? false : undefined}
        onContextMenu={gallery.protect ? (e) => e.preventDefault() : undefined}
        className={`absolute inset-0 size-full object-cover ${gallery.protect ? 'select-none [-webkit-touch-callout:none]' : ''}`}
      />
      <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-scrim/70 via-scrim/10 to-transparent" />
      <div className="relative mx-auto flex w-full max-w-content flex-col items-start gap-4 px-4 pb-10 sm:px-8 sm:pb-16">
        {date ? (
          <Text as="p" className="text-eyebrow-lg font-semibold uppercase text-scrim-ink text-shadow-photo">
            {date}
          </Text>
        ) : null}
        <Display size="cover" as="h1" className="text-scrim-ink text-shadow-photo">
          {gallery.title}
        </Display>
        <Button variant="scrim" size="lg" pill onClick={onView}>
          View gallery
        </Button>
      </div>
    </header>
  );
}
