import type { NextRequest } from 'next/server';

import { notFoundError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { getPlatform } from '@repo/platform/current';

import { handleDownloadRequest } from '@/lib/edge/gallery/download';
import { downloadRoute } from '@/lib/edge/routes';
import { devGalleryDeps } from '@/lib/galleries/devGalleryDeps';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * DEVELOPMENT ONLY (404 elsewhere): `POST /g/<slug>/download` under `next dev` — the same handler `worker.ts`
 * runs in production (plan p09 D9.5). See `../route.ts`.
 */
export const POST = withErrorHandling(
  async (req: NextRequest) => {
    if (!getPlatform().config().isDevelopment) return notFoundError();
    const route = downloadRoute(new URL(req.url).pathname, req.method);
    if (!route) return notFoundError();
    return handleDownloadRequest(req, route, await devGalleryDeps(req));
  },
  { route: 'POST /g/[slug]/download' },
);
