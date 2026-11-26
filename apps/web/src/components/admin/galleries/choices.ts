/**
 * The choices a new gallery offers, with their copy: New gallery (Phase 5) and the studio defaults
 * of Settings → Branding and → Galleries (Phase 4 M2) show the same words. Pure.
 */
export const PURPOSES = [
  {
    value: 'selection',
    label: 'Selection',
    description: 'Your client chooses favourites. They see smaller, watermarked previews; full-size files can’t be downloaded. You deliver later.',
  },
  { value: 'sharing', label: 'Sharing', description: 'Final photos. Full-size downloads when downloads open.' },
] as const;
export const ACCESS = [
  { value: 'link', label: 'Anyone with the link' },
  { value: 'password', label: 'Password' },
] as const;
export const THEMES = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'auto', label: 'Auto' },
] as const;
export const GRIDS = [
  { value: 'masonry', label: 'Masonry' },
  { value: 'justified', label: 'Justified' },
  { value: 'square', label: 'Square' },
] as const;
