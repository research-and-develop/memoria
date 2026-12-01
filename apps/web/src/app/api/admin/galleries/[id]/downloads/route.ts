import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError, notFoundError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { listDownloads, parseDownloadsCursor } from '@/lib/downloads/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/**
 * The manager's *Downloads* tab (plan p09 D9.11): who downloaded what, newest first, 50 a page
 * (`?cursor=` from the previous page's `next`). `{ data: events, next }`.
 */
export const GET = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id } = await params;
    if (!isUuid(id)) return notFoundError();
    const raw = req.nextUrl.searchParams.get('cursor');
    const cursor = raw ? parseDownloadsCursor(raw) : null;
    if (raw && !cursor) return noStore(invalidParamsError('Invalid cursor', 'cursor'));
    const page = await listDownloads(id, cursor);
    return noStore(NextResponse.json({ data: page.events, next: page.next }));
  },
  { route: 'GET /api/admin/galleries/[id]/downloads' },
);
