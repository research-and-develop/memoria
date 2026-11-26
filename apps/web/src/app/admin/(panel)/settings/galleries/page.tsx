import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { GalleriesSection } from '@/components/admin/settings/galleries/GalleriesSection';
import { getAdminSession } from '@/lib/auth/requireAdmin';
import { listAllPresets } from '@/lib/presets/presets';
import { readStoredGalleryDefaults } from '@/lib/settings/galleryDefaults';
import { getWatermark } from '@/lib/settings/watermark.cached';

export const metadata: Metadata = { title: 'Galleries' };
export const dynamic = 'force-dynamic';

/** Settings → Galleries (plan p04 T4.4, T4.9): what a new gallery starts with, and the presets. */
export default async function GalleriesSettingsPage() {
  const session = await getAdminSession();
  if (!session) redirect('/admin/login');
  const [defaults, watermark, presets] = await Promise.all([readStoredGalleryDefaults(), getWatermark(), listAllPresets()]);
  return <GalleriesSection initial={defaults} hasWatermark={watermark.kind !== 'none'} presets={presets} />;
}
