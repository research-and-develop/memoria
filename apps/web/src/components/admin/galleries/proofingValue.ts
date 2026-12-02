import type { Proofing } from '@/lib/galleries/gallerySettings';

/**
 * The client proofing fields as the forms hold them (plan p07 T7.8), and their API body. Pure: the
 * manager page (a server component) builds the initial value with it. What visitors are asked is not
 * here: it serves downloads too (p09 D9.4), so it has its own field and card.
 */
export type ProofingValue = {
  /** null = by purpose (on for selection galleries), until the photographer flips the switch. */
  enabled: boolean | null;
  /** The box as typed: digits only, blank = no number. */
  included: string;
  filenames: boolean;
  /** Visitors may leave a note on a photo (M2, D7.14); on by default. */
  notes: boolean;
  /** Visitors may ask for retouches with chips (M2, D7.15); on by default. */
  retouch: boolean;
};

export function proofingValue(proofing: Pick<Proofing, 'enabled' | 'included' | 'filenames' | 'notes' | 'retouch'>): ProofingValue {
  return { enabled: proofing.enabled, included: proofing.included === null ? '' : String(proofing.included), filenames: proofing.filenames, notes: proofing.notes, retouch: proofing.retouch };
}

/** What the API takes: blank = no number; the server checks the bounds (1–5000). */
export function proofingBody(value: ProofingValue): { proofing: { enabled: boolean | null; included: number | null; filenames: boolean; notes: boolean; retouch: boolean } } {
  return { proofing: { enabled: value.enabled, included: value.included === '' ? null : Number(value.included), filenames: value.filenames, notes: value.notes, retouch: value.retouch } };
}
