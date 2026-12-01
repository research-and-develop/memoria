import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError, jsonError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { getPlatform } from '@repo/platform/current';

import { attemptDownloadPin } from '@/lib/downloads/pinAttempt';
import { parsePin } from '@/lib/downloads/pin';
import { downloadCookieName, setCookieHeader } from '@/lib/edge/gallery/access';
import { requireVisitor } from '@/lib/proofing/visitorRequest';
import { ipKey } from '@/lib/security/rateLimit';
import { clientIp, isSecureRequest } from '@/lib/security/request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string }> };

const noStore = <T extends Response>(res: T): T => {
  res.headers.set('Cache-Control', 'no-store');
  return res;
};

/**
 * The download PIN (plan p09 D9.6): `requireVisitor` (same-origin, the `mp_` cookie, `mg_`, 30 attempts an
 * hour per visitor; a gallery with downloads open) → the PIN's shape (400, not counted) → the lockout (5
 * wrong an hour per IP, 20 a day per gallery: 429 `PIN_LOCKED`, even for the right PIN) → the compare →
 * wrong: counted, 400 `PIN_WRONG`; right: `mk_<id>` for 30 days, which `worker.ts`'s download route checks.
 */
export const POST = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const { slug } = await params;
    const check = await requireVisitor(req, slug, 'pin', 'downloads');
    if (!check.ok) return check.response;
    const { gallery, visitorId, keys } = check.visitor;

    const body = (await req.json().catch(() => ({}))) as { pin?: unknown };
    const pin = parsePin(body?.pin);
    if (pin === null) return noStore(invalidParamsError('Enter the 4-digit PIN.', 'pin'));

    const config = getPlatform().config();
    const now = new Date();
    const result = await attemptDownloadPin({ gallery, visitorId, pin, ipKey: await ipKey(clientIp(req), config.hashSalt, now), keys, settingsKey: config.settingsKey, now });
    switch (result.kind) {
      case 'no-pin':
        return noStore(jsonError(409, { error: 'No PIN', errorCode: 'PIN_NOT_SET', details: { message: 'This gallery needs no PIN.' } }));
      case 'locked': {
        const res = jsonError(429, {
          error: 'Too many wrong PINs',
          errorCode: 'PIN_LOCKED',
          details: { message: 'Too many wrong PINs. Ask the photographer for the PIN.', retryAfterSeconds: result.retryAfterSeconds },
        });
        res.headers.set('Retry-After', String(result.retryAfterSeconds));
        return noStore(res);
      }
      case 'wrong':
        return noStore(jsonError(400, { error: 'Wrong PIN', errorCode: 'PIN_WRONG', details: { message: 'That PIN is not right.', field: 'pin' } }));
      case 'ok': {
        const res = noStore(NextResponse.json({ data: { ok: true } }));
        res.headers.append('Set-Cookie', setCookieHeader(downloadCookieName(gallery.id), result.cookie, { maxAge: result.maxAge, secure: isSecureRequest(req.headers, req.url) }));
        return res;
      }
    }
  },
  { route: 'POST /api/g/[slug]/downloads/pin' },
);
