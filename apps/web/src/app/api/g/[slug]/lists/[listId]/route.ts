import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError, notFoundError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';
import { logger } from '@repo/logger';

import { deleteList, renameList } from '@/lib/proofing/lists';
import { parseListName } from '@/lib/proofing/parseListInput';
import { requireVisitor } from '@/lib/proofing/visitorRequest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string; listId: string }> };

const noStore = <T extends Response>(res: T): T => {
  res.headers.set('Cache-Control', 'no-store');
  return res;
};

/** Rename one of the visitor's own named lists (plan p07 D7.17); another visitor's list → 404. */
export const PATCH = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const { slug, listId } = await params;
    const check = await requireVisitor(req, slug, 'lists');
    if (!check.ok) return check.response;
    if (!isUuid(listId)) return noStore(notFoundError());
    const parsed = parseListName(await req.json().catch(() => ({})));
    if (!parsed.ok) return noStore(invalidParamsError(parsed.message, parsed.field));
    return noStore(NextResponse.json({ data: await renameList(check.visitor, listId, parsed.value, new Date()) }));
  },
  { route: 'PATCH /api/g/[slug]/lists/[listId]' },
);

/** Delete one of the visitor's own named lists and its photos (plan p07 D7.17); another visitor's list → 404. */
export const DELETE = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const { slug, listId } = await params;
    const check = await requireVisitor(req, slug, 'lists');
    if (!check.ok) return check.response;
    if (!isUuid(listId)) return noStore(notFoundError());
    await deleteList(check.visitor, listId);
    logger.info({ event: 'proofing_list_deleted', galleryId: check.visitor.gallery.id, visitorId: check.visitor.visitorId, listId });
    return noStore(NextResponse.json({ data: { id: listId } }));
  },
  { route: 'DELETE /api/g/[slug]/lists/[listId]' },
);
