import { Text } from '@repo/ui/typography';

import type { GalleryTheme } from '@/lib/galleries/gallerySettings';
import type { ViewStudio } from '@/lib/edge/gallery/view';

import { ShareButton } from './ShareButton';

/**
 * The gallery's top bar (plan p06 T6.5): the studio's logo, else its name (a link to its website
 * when it has an `https` one: `rel="noopener noreferrer"`, D6.18), and Share. Sticky, with the set
 * navigation below it (`children`) so the sets stay in reach on a phone. The logo (plan p04 T4.8) is
 * the version for the gallery's background; `auto` lets the browser pick by its colour scheme.
 */
export function GalleryHeader({ studio, theme, title, children }: { studio: ViewStudio; theme: GalleryTheme; title: string; children?: React.ReactNode }) {
  const name = <StudioMark studio={studio} theme={theme} />;
  return (
    <div className="sticky top-0 z-20 border-b border-line bg-ground/95 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-content items-center justify-between gap-4 px-4 sm:px-8">
        {studio.website ? (
          <a href={studio.website} target="_blank" rel="noopener noreferrer" className="min-w-0 rounded-control hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
            {name}
          </a>
        ) : (
          name
        )}
        <ShareButton title={title} />
      </div>
      {children}
    </div>
  );
}

const LOGO = 'block h-8 w-auto max-w-40 object-contain sm:h-10';

/** The logo for the theme (`auto`: the dark one under a dark colour scheme), else the name in text. */
function StudioMark({ studio, theme }: { studio: ViewStudio; theme: GalleryTheme }) {
  const { light, dark } = studio.logo;
  if (theme === 'auto' && light && dark) {
    return (
      <picture>
        <source srcSet={dark} media="(prefers-color-scheme: dark)" />
        <img src={light} alt={studio.name} className={LOGO} />
      </picture>
    );
  }
  const src = theme === 'dark' ? dark : light;
  if (src) return <img src={src} alt={studio.name} className={LOGO} />;
  return (
    <Text weight="semibold" className="truncate">
      {studio.name}
    </Text>
  );
}
