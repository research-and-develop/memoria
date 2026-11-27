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
/**
 * Image delivery (plan p06 D6.21–D6.23; D6.19's cost and the 60 s revocation lag stated as decided).
 * The cost line is the photographer's to weigh: the free plan's Worker requests are a daily allowance.
 */
export const DELIVERY = [
  {
    value: 'public',
    label: 'Public links',
    description: 'Fast and free: photos load from your media domain. Someone who kept a photo’s address can still open it after you unpublish.',
  },
  {
    value: 'protected',
    label: 'Protected',
    description:
      'Every photo is checked against the gallery’s access before it is sent: unpublishing, a new link or a new password also stops photos already shared, within a minute. Each photo viewed costs about 2 Worker requests (the free plan allows 100,000 a day): a 300-photo gallery browsed in full uses about 600.',
  },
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
/**
 * What a visitor is asked before their first heart (plan p07 D7.23; Phase 9's downloads too). The
 * studio sees the name, else the email, else *Guest N*. Emails are never checked or written to.
 */
export const IDENTIFY = [
  { value: 'name', label: 'Their name', description: 'A name is required; an email is optional.' },
  { value: 'email', label: 'Their email', description: 'An email is required; a name is optional. It is never checked or written to.' },
  { value: 'either', label: 'Name or email', description: 'One box: they type whichever they like.' },
  { value: 'none', label: 'Nothing', description: 'No question. You see them as Guest 1, Guest 2…' },
] as const;
