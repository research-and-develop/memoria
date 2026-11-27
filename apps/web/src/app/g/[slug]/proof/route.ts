import type { NextRequest } from 'next/server';

import { notFoundError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { getPlatform } from '@repo/platform/current';

import { handleProofRequest } from '@/lib/edge/gallery/proof';
import { proofRoute } from '@/lib/edge/routes';
import { devGalleryDeps } from '@/lib/galleries/devGalleryDeps';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * DEVELOPMENT ONLY (404 elsewhere): `POST /g/<slug>/proof` under `next dev` — the same handler `worker.ts`
 * runs in production (plan p07 D7.6). See `../route.ts`.
 */
export const POST = withErrorHandling(
  async (req: NextRequest) => {
    if (!getPlatform().config().isDevelopment) return notFoundError();
    const route = proofRoute(new URL(req.url).pathname, req.method);
    if (!route) return notFoundError();
    return handleProofRequest(req, route, await devGalleryDeps(req));
  },
  { route: 'POST /g/[slug]/proof' },
);
