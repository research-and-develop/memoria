/**
 * The per-visitor rate rules of the proofing writes (plan p07, *Errors and limits*). IMPORT-FREE: the
 * edge proof route (`worker.ts`) and `requireVisitor` (Next) count in the same `rate_limits` buckets.
 * The shape is `RateRule` (lib/security/rateLimit.ts), repeated here so nothing server-only is imported.
 */
export type VisitorRateRule = { bucket: string; limit: number; windowSeconds: number };

export type VisitorAction = 'proof' | 'identity' | 'selection' | 'notes' | 'threads' | 'lists' | 'pin' | 'continue';

const RULES: Record<VisitorAction, { limit: number; windowSeconds: number }> = {
  /** Proof flushes (hearts, verdicts, list membership, retouch): 120 per 10 minutes. */
  proof: { limit: 120, windowSeconds: 600 },
  /** Asked again after the setting changed (PATCH visitor, D7.23): 20 an hour. */
  identity: { limit: 20, windowSeconds: 3600 },
  /** Submit and reopen together: 20 an hour. */
  selection: { limit: 20, windowSeconds: 3600 },
  /** Notes (M2): 30 per 10 minutes. */
  notes: { limit: 30, windowSeconds: 600 },
  /** Reading a thread (M2: the lightbox opens one per photo): 120 per 10 minutes. */
  threads: { limit: 120, windowSeconds: 600 },
  /** Named lists (M3): 30 an hour. */
  lists: { limit: 30, windowSeconds: 3600 },
  /** Download PIN attempts, right or wrong (p09 D9.6; the wrong ones also count per IP and gallery): 30 an hour. */
  pin: { limit: 30, windowSeconds: 3600 },
  /** *Continue on another device* links (D7.16): 10 an hour. */
  continue: { limit: 10, windowSeconds: 3600 },
};

/** Buckets are per visitor id (a UUID; never a name or an address). */
export function visitorRule(action: VisitorAction, visitorId: string): VisitorRateRule {
  return { bucket: `proofing:${action}:${visitorId}`, ...RULES[action] };
}

/** The fixed window a moment falls in (as `windowStart` in lib/security/rateLimit.ts; pinned equal by limits.test.ts). */
export function visitorWindowStart(now: Date, windowSeconds: number): string {
  const ms = windowSeconds * 1000;
  return new Date(Math.floor(now.getTime() / ms) * ms).toISOString();
}

/** Notes a gallery accepts a day, all visitors together (plan p07 D7.14): 1,000. */
export function galleryNotesRule(galleryId: string): VisitorRateRule {
  return { bucket: `proofing:notes-gallery:${galleryId}`, limit: 1000, windowSeconds: 86_400 };
}
