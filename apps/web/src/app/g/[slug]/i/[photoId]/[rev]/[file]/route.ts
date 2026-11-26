import type { NextRequest } from 'next/server';

import { notFoundError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { getPlatform } from '@repo/platform/current';

import { handleImageRequest } from '@/lib/edge/gallery/image';
import { imageRoute } from '@/lib/edge/routes';
import { devGalleryDeps } from '@/lib/galleries/devGalleryDeps';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * DEVELOPMENT ONLY (404 elsewhere): a protected gallery's image under `next dev`, the same handler
 * `worker.ts` runs in production (plan p06 D6.23), reading the private bucket through
 * `getPlatform().blobs('originals')`. See `../../../../route.ts`.
 */
async function serve(req: NextRequest): Promise<Response> {
  if (!getPlatform().config().isDevelopment) return notFoundError();
  const route = imageRoute(new URL(req.url).pathname, req.method);
  if (!route) return notFoundError();
  return handleImageRequest(req, route, await devGalleryDeps(req));
}

export const GET = withErrorHandling(serve, { route: 'GET /g/[slug]/i/[photoId]/[rev]/[file]' });
export const HEAD = withErrorHandling(serve, { route: 'HEAD /g/[slug]/i/[photoId]/[rev]/[file]' });
