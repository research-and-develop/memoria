import { twMerge } from '@repo/ui/cn';
import { Text } from '@repo/ui/typography';

import type { ViewGallery, ViewStudio } from '@/lib/edge/gallery/view';

const SIZE = 'block h-8 w-auto max-w-40 object-contain sm:h-10';

/**
 * The studio's logo for the gallery's theme (plan p04 T4.8: `auto` lets the browser pick the dark one
 * under a dark colour scheme), else its name in text. The gallery header and the password page.
 */
export function StudioMark({ studio, theme, className, fallback }: { studio: ViewStudio; theme: ViewGallery['theme']; className?: string; fallback?: React.ReactNode }) {
  const { light, dark } = studio.logo;
  if (theme === 'auto' && light && dark) {
    return (
      <picture>
        <source srcSet={dark} media="(prefers-color-scheme: dark)" />
        <img src={light} alt={studio.name} className={twMerge(SIZE, className)} />
      </picture>
    );
  }
  const src = theme === 'dark' ? dark : light;
  if (src) return <img src={src} alt={studio.name} className={twMerge(SIZE, className)} />;
  return (
    fallback ?? (
      <Text weight="semibold" className="truncate">
        {studio.name}
      </Text>
    )
  );
}
