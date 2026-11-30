import { isUuid } from '@repo/core/validation';

import { getListInGallery } from '@/lib/db/queries/favorite_lists';
import { getGallery } from '@/lib/db/queries/galleries';
import { getVisitor } from '@/lib/db/queries/visitors';
import { parseGallerySettings } from '@/lib/galleries/gallerySettings';
import { JobError } from '@/lib/jobs/types';
import { visitorLabel } from '@/lib/proofing/label';

import { renderLayout } from '../layout';
import type { EmailTemplate } from '../types';

/**
 * "A selection was submitted" (plan p07 D7.13), to the studio's account email only. The stored
 * parameters are ids, `{ galleryId, listId }`; `load` reads at send time (the `galleryReady` model):
 * the gallery (deleted → `GALLERY_GONE`), the list (no longer submitted → permanent
 * `SELECTION_REOPENED`: the next submit sends a new email), the visitor's label (name, else email,
 * else *Guest N*, D7.23), the visible count, the number included and the note. React- and Next-free:
 * the relay runs it (guard `relay-graph`).
 *
 * The subject carries no visitor name (D3.15). The name and the note are text, escaped by the layout.
 */
export type ProofingSubmittedParams = { galleryId: string; listId: string };

export type ProofingSubmittedValue = {
  galleryId: string;
  galleryTitle: string;
  visitor: string;
  count: number;
  included: number | null;
  note: string | null;
};

/** No control, format or bidi character in a subject, a heading or a name. */
const plain = (value: string) => value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
const photos = (n: number) => `${n} photo${n === 1 ? '' : 's'}`;

/** "Maria submitted 48 photos (of 50 included)." — and the alert case, and no number (D7.9). */
export function submittedSentence(value: Pick<ProofingSubmittedValue, 'visitor' | 'count' | 'included'>): string {
  const who = plain(value.visitor) || 'A client';
  if (value.included === null) return `${who} submitted ${photos(value.count)}.`;
  if (value.count > value.included) return `${who} submitted ${photos(value.count)}: ${value.count - value.included} over the ${value.included} included.`;
  return `${who} submitted ${photos(value.count)} (of ${value.included} included).`;
}

export const proofingSubmittedTemplate: EmailTemplate<ProofingSubmittedParams, ProofingSubmittedValue> = {
  id: 'proofing.submitted',
  label: 'Selection submitted',
  parse(params) {
    if (typeof params !== 'object' || params === null) return null;
    const p = params as Record<string, unknown>;
    return isUuid(p.galleryId) && isUuid(p.listId) ? { galleryId: p.galleryId, listId: p.listId } : null;
  },
  async load({ galleryId, listId }, { opts }) {
    const gallery = await getGallery(galleryId, opts);
    if (!gallery || gallery.deleted_at) throw new JobError('GALLERY_GONE', { permanent: true });
    const list = await getListInGallery({ id: listId, galleryId }, opts);
    if (!list || list.kind !== 'favourites' || list.submitted_at === null) throw new JobError('SELECTION_REOPENED', { permanent: true });
    const visitor = await getVisitor({ id: list.visitor_id, galleryId }, opts);
    const label = visitor ? visitorLabel({ name: visitor.name, email: visitor.email, guestNo: visitor.guest_no }) : 'A client';
    return {
      galleryId,
      galleryTitle: gallery.title,
      visitor: label,
      count: list.visible,
      included: parseGallerySettings(gallery.settings).value.proofing.included,
      note: list.note?.trim() ? list.note.trim() : null,
    };
  },
  render(value, ctx) {
    const title = plain(value.galleryTitle) || 'A gallery';
    const paragraphs = [submittedSentence(value), ...(value.note ? ['Their note:', ...value.note.split(/\n{2,}/).filter(Boolean)] : [])];
    const action = ctx.siteUrl ? { label: 'Open the gallery', href: ctx.link(`/admin/galleries/${value.galleryId}`) } : undefined;
    return {
      subject: `${title} — a selection was submitted`.replace(/\s+/g, ' '),
      ...renderLayout(ctx, { heading: title, paragraphs, ...(action ? { action } : {}) }),
    };
  },
};
