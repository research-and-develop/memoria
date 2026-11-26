import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError, tooManyRequestsError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';

import { noStore, signInError } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { hitRateLimits } from '@/lib/security/rateLimit';
import { mintLogoUpload } from '@/lib/settings/logo';
import { isLogoImageType, LOGO_MAX_BYTES } from '@/lib/settings/parseLogo';
import { canUseImageWatermark } from '@/lib/settings/watermark';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Uploads minted per hour: plenty to try a few images, few enough to bound a stolen session. */
const UPLOADS_PER_HOUR = 20;

/**
 * Mint the upload of a logo image (plan p04 T4.8, D4.17): a presigned PUT straight to R2 (or the
 * development route), never through this Worker. The key is generated here; `PATCH …/branding`
 * re-checks the stored object with `head()`. Like the watermark, it needs a URL a browser can load
 * the image from: the public media domain in production.
 */
export const POST = withErrorHandling(
  async (req: NextRequest) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const body = (await req.json().catch(() => ({}))) as { contentType?: unknown; size?: unknown };
    if (!isLogoImageType(body.contentType)) return noStore(invalidParamsError('Choose a PNG or WebP image.', 'contentType'));
    const size = body.size;
    if (typeof size !== 'number' || !Number.isInteger(size) || size <= 0 || size > LOGO_MAX_BYTES) {
      return noStore(invalidParamsError('The logo must be at most 1 MB.', 'size'));
    }
    if (!canUseImageWatermark()) return signInError(409, 'MEDIA_DOMAIN_REQUIRED', 'A logo needs the public media domain. Set it up first (see the deployment guide).');
    const limit = await hitRateLimits([{ bucket: 'logo_upload', limit: UPLOADS_PER_HOUR, windowSeconds: 3600 }]);
    if (limit.limited) return noStore(tooManyRequestsError(limit.retryAfterSeconds, 'Too many uploads. Try again later.'));
    return noStore(NextResponse.json({ data: await mintLogoUpload(body.contentType, size) }));
  },
  { route: 'POST /api/admin/settings/branding/logo/upload' },
);
