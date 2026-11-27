import 'server-only';

import { batch, type Options } from '@repo/db/client';

import { insertSystemListsStatement } from '@/lib/db/queries/favorite_lists';
import { insertVisitorStatement, updateVisitorIdentityStatement } from '@/lib/db/queries/visitors';
import type { RateRule } from '@/lib/security/rateLimit';

import type { VisitorIdentity } from './parseVisitorInput';
import type { VisitorState } from './state';

/**
 * Who you are (plan p07 D7.3, D7.23): the work of `POST /api/g/[slug]/visitor` after its checks, and of
 * the PATCH that asks again. The route keeps the order (same-origin → IP counter → the gallery → parse →
 * Turnstile → access → the daily cap → this).
 */

/** Identify from one IP (/64 for IPv6, `ipKey`): 20 an hour. */
export const IDENTIFY_IP_RULE = (ipKey: string): RateRule => ({ bucket: `proofing:identify:ip:${ipKey}`, limit: 20, windowSeconds: 3600 });

/** The state of a visitor just made: two empty system lists. */
export function newVisitorState(identity: VisitorIdentity): VisitorState {
  return {
    name: identity.name,
    email: identity.email,
    selection: { submittedAt: null, reopenedAt: null, submitCount: 0, note: null },
    favourites: [],
    rejected: [],
    lists: [],
    retouch: {},
  };
}

/**
 * One batch: the visitor (only into a published, live gallery) and its favourites and rejected lists
 * (only when the visitor row went in). Returns the new id, or null when the gallery stopped being
 * published between the check and the batch.
 */
export async function createVisitor(
  input: { galleryId: string; mvId: string | null; identity: VisitorIdentity; now: Date },
  opts?: Options,
): Promise<string | null> {
  const id = crypto.randomUUID();
  const now = input.now.toISOString();
  const [visitor] = await batch(
    [
      insertVisitorStatement({ id, galleryId: input.galleryId, mvId: input.mvId, name: input.identity.name, email: input.identity.email, now }),
      insertSystemListsStatement({ visitorId: id, galleryId: input.galleryId, favouritesId: crypto.randomUUID(), rejectedId: crypto.randomUUID(), now }),
    ],
    opts,
  );
  return (visitor?.changes ?? 0) > 0 ? id : null;
}

/** What the gallery now asks and the row lacks (D7.23): a given value replaces, null keeps. False when no row changed. */
export async function updateVisitorIdentity(input: { visitorId: string; galleryId: string; identity: VisitorIdentity; now: Date }, opts?: Options): Promise<boolean> {
  const [result] = await batch(
    [updateVisitorIdentityStatement({ id: input.visitorId, galleryId: input.galleryId, name: input.identity.name, email: input.identity.email, now: input.now.toISOString() })],
    opts,
  );
  return (result?.changes ?? 0) > 0;
}
