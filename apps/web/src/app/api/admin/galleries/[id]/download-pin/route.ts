import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError, notFoundError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { revealDownloadPin, setDownloadPin } from '@/lib/downloads/downloadPin';
import { parsePin } from '@/lib/downloads/pin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/** The gallery's download PIN for the sharing panel and the Downloads card (plan p09 D9.6, D9.11); null without one. Never cached or logged. */
export const GET = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id } = await params;
    if (!isUuid(id)) return notFoundError();
    return noStore(NextResponse.json({ data: { pin: await revealDownloadPin(id) } }));
  },
  { route: 'GET /api/admin/galleries/[id]/download-pin' },
);

/** Set or change it: `{ pin }`, four digits. Old `mk_` cookies stop (the version moves). */
export const PUT = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id } = await params;
    if (!isUuid(id)) return notFoundError();
    const body = (await req.json().catch(() => ({}))) as { pin?: unknown };
    const pin = parsePin(body.pin);
    if (!pin) return invalidParamsError('Enter four digits.', 'pin');
    const version = await setDownloadPin(id, pin);
    return noStore(NextResponse.json({ data: { pin, version } }));
  },
  { route: 'PUT /api/admin/galleries/[id]/download-pin' },
);

/** Remove it: downloads no longer ask for a PIN. */
export const DELETE = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id } = await params;
    if (!isUuid(id)) return notFoundError();
    const version = await setDownloadPin(id, null);
    return noStore(NextResponse.json({ data: { pin: null, version } }));
  },
  { route: 'DELETE /api/admin/galleries/[id]/download-pin' },
);
