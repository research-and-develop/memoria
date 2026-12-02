import { NextResponse, type NextRequest } from 'next/server';

import { notFoundError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';
import { logger } from '@repo/logger';

import { shareList, stopSharingList } from '@/lib/proofing/lists';
import { requireVisitor } from '@/lib/proofing/visitorRequest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string; listId: string }> };

const noStore = <T extends Response>(res: T): T => {
  res.headers.set('Cache-Control', 'no-store');
  return res;
};

/**
 * *Share list* (plan p07 D7.17): `requireVisitor` (the `lists` rule) → one of the visitor's own named
 * lists gets a random token (or keeps its own) → `{ id, shared: true, url }`, the link
 * `/g/<slug>?list=<token>`. The link is read-only and still opens only through the gallery's access
 * (`worker.ts`). Another visitor's list → 404.
 */
export const POST = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const { slug, listId } = await params;
    const check = await requireVisitor(req, slug, 'lists');
    if (!check.ok) return check.response;
    if (!isUuid(listId)) return noStore(notFoundError());
    const token = await shareList(check.visitor, listId, new Date());
    const url = new URL(`/g/${check.visitor.gallery.slug}`, req.url);
    url.searchParams.set('list', token);
    logger.info({ event: 'proofing_list_shared', galleryId: check.visitor.gallery.id, visitorId: check.visitor.visitorId, listId });
    return noStore(NextResponse.json({ data: { id: listId, shared: true, url: url.toString() } }));
  },
  { route: 'POST /api/g/[slug]/lists/[listId]/share' },
);

/** *Stop sharing*: the token is cleared, so every link to the list answers 404 at once. */
export const DELETE = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const { slug, listId } = await params;
    const check = await requireVisitor(req, slug, 'lists');
    if (!check.ok) return check.response;
    if (!isUuid(listId)) return noStore(notFoundError());
    await stopSharingList(check.visitor, listId, new Date());
    logger.info({ event: 'proofing_list_unshared', galleryId: check.visitor.gallery.id, visitorId: check.visitor.visitorId, listId });
    return noStore(NextResponse.json({ data: { id: listId, shared: false } }));
  },
  { route: 'DELETE /api/g/[slug]/lists/[listId]/share' },
);
