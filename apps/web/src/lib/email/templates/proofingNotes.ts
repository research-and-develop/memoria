import { isUuid } from '@repo/core/validation';

import { getGallery } from '@/lib/db/queries/galleries';
import { countGalleryNotes, NOTES_PER_DIGEST_CAP } from '@/lib/db/queries/photo_comments';
import { JobError } from '@/lib/jobs/types';

import { renderLayout } from '../layout';
import type { EmailTemplate } from '../types';

/**
 * The studio's notes digest (plan p07 D7.13): at most one an hour per gallery, to the account email,
 * 15 minutes after the hour's first note. The parameters are ids and the UTC hour; `load` counts the
 * visitor notes of that hour at send time (bounded) and the email says how many and from how many
 * people, **never the notes' text or a name** (nothing a stranger typed is mailed on). React- and
 * Next-free: the relay runs it (guard `relay-graph`).
 */
export type ProofingNotesParams = { galleryId: string; hour: string };
export type ProofingNotesValue = { galleryId: string; galleryTitle: string; notes: number; people: number };

const HOUR_MS = 3_600_000;
const HOUR_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:00:00\.000Z$/;

/** The UTC hour a moment falls in, as the digest's key part and `load`'s window start. */
export function digestHour(now: Date): string {
  return new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS).toISOString();
}

/** One digest per gallery and UTC hour (`jobs.dedupe_key`). */
export const digestDedupeKey = (galleryId: string, hour: string) => `proofing.notes:${galleryId}:${hour}`;

/** The sample Settings → Emails could preview: no real gallery. */
export const SAMPLE_PROOFING_NOTES: ProofingNotesValue = Object.freeze({ galleryId: '00000000-0000-4000-8000-000000000000', galleryTitle: 'Maria & Jonas', notes: 3, people: 2 });

/** No control, format or bidi character in a subject or a heading. */
const plain = (value: string) => value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim();

/** "3 new notes from 2 people on Maria & Jonas." */
export function notesSentence(value: Pick<ProofingNotesValue, 'notes' | 'people' | 'galleryTitle'>): string {
  const notes = value.notes > NOTES_PER_DIGEST_CAP ? `More than ${NOTES_PER_DIGEST_CAP} new notes` : value.notes === 1 ? '1 new note' : `${value.notes} new notes`;
  const people = value.people === 1 ? '1 person' : `${value.people} people`;
  return `${notes} from ${people} on ${value.galleryTitle}.`;
}

export const proofingNotesTemplate: EmailTemplate<ProofingNotesParams, ProofingNotesValue> = {
  id: 'proofing.notes',
  label: 'New notes on photos',
  parse(params) {
    if (typeof params !== 'object' || params === null) return null;
    const p = params as Record<string, unknown>;
    return isUuid(p.galleryId) && typeof p.hour === 'string' && HOUR_RE.test(p.hour) ? { galleryId: p.galleryId, hour: p.hour } : null;
  },
  async load({ galleryId, hour }, { opts }) {
    const gallery = await getGallery(galleryId, opts);
    if (!gallery || gallery.deleted_at) throw new JobError('GALLERY_GONE', { permanent: true });
    const to = new Date(Date.parse(hour) + HOUR_MS).toISOString();
    const { notes, people } = await countGalleryNotes({ galleryId, from: hour, to }, opts);
    // The notes were deleted before the digest went out (or the one that queued it was refused).
    if (notes === 0) throw new JobError('NO_NEW_NOTES', { permanent: true });
    return { galleryId, galleryTitle: gallery.title, notes, people };
  },
  render(value, ctx) {
    const title = plain(value.galleryTitle) || 'Your gallery';
    return {
      subject: `${title} — new notes from your client`,
      ...renderLayout(ctx, {
        heading: title,
        paragraphs: [notesSentence({ ...value, galleryTitle: title }), 'Read and answer them in the gallery’s photos.'],
        action: { label: 'Open the gallery', href: ctx.link(`/admin/galleries/${value.galleryId}`) },
      }),
    };
  },
};
