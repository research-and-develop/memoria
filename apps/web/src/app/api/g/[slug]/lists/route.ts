import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { logger } from '@repo/logger';

import { createList } from '@/lib/proofing/lists';
import { parseListName } from '@/lib/proofing/parseListInput';
import { requireVisitor } from '@/lib/proofing/visitorRequest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string }> };

const noStore = <T extends Response>(res: T): T => {
  res.headers.set('Cache-Control', 'no-store');
  return res;
};

/**
 * A new named list (plan p07 D7.17): `requireVisitor` (its `lists` rule: 30 an hour) → `{ name }`
 * (1–40 characters) → the write, ≤ 10 a visitor and no repeated name (409 `LIST_LIMIT` /
 * `LIST_NAME_TAKEN`). 201 `{ data: list }`. Logs ids only, never the name.
 */
export const POST = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const { slug } = await params;
    const check = await requireVisitor(req, slug, 'lists');
    if (!check.ok) return check.response;
    const parsed = parseListName(await req.json().catch(() => ({})));
    if (!parsed.ok) return noStore(invalidParamsError(parsed.message, parsed.field));
    const list = await createList(check.visitor, parsed.value, new Date());
    logger.info({ event: 'proofing_list_created', galleryId: check.visitor.gallery.id, visitorId: check.visitor.visitorId, listId: list.id });
    return noStore(NextResponse.json({ data: list }, { status: 201 }));
  },
  { route: 'POST /api/g/[slug]/lists' },
);
