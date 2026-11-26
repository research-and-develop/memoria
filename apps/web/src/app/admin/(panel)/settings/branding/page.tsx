import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { BrandingSection } from '@/components/admin/settings/branding/BrandingSection';
import { getAdminSession } from '@/lib/auth/requireAdmin';
import { getBranding } from '@/lib/settings/branding.cached';
import { getStudio } from '@/lib/settings/studio.cached';

export const metadata: Metadata = { title: 'Branding' };
export const dynamic = 'force-dynamic';

/** Settings → Branding (plan p04 T4.4): the look new galleries start from. */
export default async function BrandingSettingsPage() {
  const session = await getAdminSession();
  if (!session) redirect('/admin/login');
  const [branding, studio] = await Promise.all([getBranding(), getStudio()]);
  return <BrandingSection initial={branding} studioName={studio.name} />;
}
