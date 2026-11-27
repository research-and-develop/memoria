import type { Proofing, VisitorIdentify } from '@/lib/galleries/gallerySettings';

/**
 * The client proofing fields as the forms hold them (plan p07 T7.8), and their API body. Pure: the
 * manager page (a server component) builds the initial value with it.
 */
export type ProofingValue = {
  /** null = by purpose (on for selection galleries), until the photographer flips the switch. */
  enabled: boolean | null;
  /** The box as typed: digits only, blank = no number. */
  included: string;
  filenames: boolean;
  identify: VisitorIdentify;
};

export function proofingValue(proofing: Pick<Proofing, 'enabled' | 'included' | 'filenames'>, identify: VisitorIdentify): ProofingValue {
  return { enabled: proofing.enabled, included: proofing.included === null ? '' : String(proofing.included), filenames: proofing.filenames, identify };
}

/** What the API takes: blank = no number; the server checks the bounds (1–5000). */
export function proofingBody(value: ProofingValue): { proofing: { enabled: boolean | null; included: number | null; filenames: boolean }; identify: VisitorIdentify } {
  return { proofing: { enabled: value.enabled, included: value.included === '' ? null : Number(value.included), filenames: value.filenames }, identify: value.identify };
}
