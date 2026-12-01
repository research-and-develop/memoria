import type { ViewGallery, ViewStudio } from '@/lib/edge/gallery/view';

import { ShareButton } from './ShareButton';
import { StudioMark } from './StudioMark';

/**
 * The gallery's top bar (plan p06 T6.5): the studio's logo, else its name (a link to its website
 * when it has an `https` one: `rel="noopener noreferrer"`, D6.18), and Share. Sticky, with the set
 * navigation below it (`children`) so the sets stay in reach on a phone. The logo (plan p04 T4.8) is
 * the version for the gallery's background; `auto` lets the browser pick by its colour scheme.
 */
export function GalleryHeader({
  studio,
  theme,
  title,
  actions,
  children,
}: {
  studio: ViewStudio;
  theme: ViewGallery['theme'];
  title: string;
  /** Beside Share: *Download all* (p09 T9.3). */
  actions?: React.ReactNode;
  children?: React.ReactNode;
}) {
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
        <div className="flex items-center gap-2">
          {actions}
          <ShareButton title={title} />
        </div>
      </div>
      {children}
    </div>
  );
}
