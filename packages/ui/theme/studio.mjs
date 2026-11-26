/**
 * The studio theme: EVERY visual value of the admin UI lives here, and only here.
 *
 * To restyle the app, edit this file. Nothing else names a colour, a size or a radius:
 * - colours are ROLES (what a colour is for: `accent`, `surface`, `ink-muted`), never a hue
 *   (`green`, `white`). Components use the roles through Tailwind (`bg-accent`, `text-ink-muted`);
 *   the preset turns each role into a CSS variable (`--color-accent`), so a second theme is just
 *   another set of values for the same roles (`theme/cssVars.mjs`). Guard: no-raw-colors.
 * - the type scale, weights, radii, shadows and widths become Tailwind tokens (`text-body`,
 *   `font-title`, `rounded-card`, `shadow-control`). tailwind-merge learns their names from here
 *   (`cn.ts`), so adding a token needs no second edit.
 * - contrast: `colorContrast.test.ts` re-checks every text/surface pair against these values
 *   (WCAG AA), so a colour change that breaks legibility fails the suite.
 *
 * Source: docs/design/HANDOFF.md → Design tokens (Studio). Plain data, no imports: the preset
 * (Node), the tests and client components all read it.
 */

/** Colour roles, grouped. A key `DEFAULT` is the bare name (`ink`); others are `group-key` (`ink-muted`). */
export const colors = {
  /** Page background. */
  ground: '#F6F6F4',
  /** Cards, fields, header, menus: anything raised above the ground. */
  surface: '#FFFFFF',
  /** Subtle fill: hover, disabled fields, quiet cards, the segmented control's track. */
  wash: '#EEEEEB',
  ink: {
    /** Primary text; the dark button's fill. */
    DEFAULT: '#16171A',
    /** Secondary text. */
    2: '#3A3C41',
    /** Tertiary text and placeholders (AA on every surface). */
    muted: '#5D6066',
    /** Disabled text and decoration only (below AA). */
    faint: '#8A8C91',
    /** The dark button's hover fill. */
    hover: '#2C2E33',
  },
  line: {
    /** Dividers, card borders. */
    DEFAULT: '#E4E4E0',
    /** Secondary button border. */
    control: '#DADAD5',
    /** Form field border. */
    input: '#C9CAC4',
  },
  accent: {
    /** Primary actions, selection, links on light surfaces. */
    DEFAULT: '#1F6F5C',
    /** Accent text on a tint; the primary button's hover. */
    ink: '#17564A',
    /** Accent-tinted fill (selected rows, accent pills). */
    tint: '#EAF2EF',
    /** The primary button's hover fill (a gallery computes its own: theme/galleryAccent.mjs). */
    hover: '#17564A',
  },
  /** Keyboard focus ring and focused field border. */
  focus: '#17564A',
  /** Text and icons on a filled surface (accent, ink, danger). */
  inverse: '#FFFFFF',
  /** Count badges and warnings: on `surface` only. */
  alert: '#B4530A',
  /**
   * A dark veil over a PHOTO, always with an opacity: badges `bg-scrim/80 text-scrim-ink` (text AA
   * over any photo), icon buttons `bg-scrim/55 text-scrim-ink` (3:1; the `scrim` Button variant).
   * The same in every theme, the gallery's and the lightbox's too: it sits on the picture, not on
   * the page (colorContrast.test.ts pins both over a white photo). `scrim-ink` is the text on it, not
   * `inverse`: that one is the text on an ACCENT fill, dark under a light accent (the lightbox's).
   */
  scrim: { DEFAULT: '#16171A', ink: '#FFFFFF' },
  danger: {
    /** Destructive actions, error text. */
    DEFAULT: '#9B2C22',
    /** Error banner fill. */
    wash: '#F7E3E1',
  },
  // Gallery status pills: a fill and the text on it.
  live: { bg: '#E3F1EC', fg: '#17564A' },
  proofing: { bg: '#FCEFD9', fg: '#8A4B00' },
  draft: { bg: '#EEEEEB', fg: '#45474C' },
  scheduled: { bg: '#E4EBF8', fg: '#2747A0' },
  expired: { bg: '#F7E3E1', fg: '#9B2C22' },
};

/**
 * The type scale: [size, { lineHeight, letterSpacing? }]. Use it through the typography
 * primitives; a screen never sets a size of its own (guard: no-one-off-text-size).
 * @type {Record<string, [string, { lineHeight: string; letterSpacing?: string }]>}
 */
export const fontSize = {
  /** 11 px: badges, tab counts, avatar initials. */
  micro: ['0.6875rem', { lineHeight: '1.3' }],
  /** 12 px: meta lines, pills, filenames. */
  caption: ['0.75rem', { lineHeight: '1.4' }],
  /** 13 px: list rows, labels, secondary text. */
  'body-sm': ['0.8125rem', { lineHeight: '1.45' }],
  /** 14 px: the default. */
  body: ['0.875rem', { lineHeight: '1.45' }],
  /** 15 px: form fields from `sm` up. */
  'body-lg': ['0.9375rem', { lineHeight: '1.45' }],
  /** 16 px: form fields below `sm` (iOS zooms into a field under 16 px). */
  field: ['1rem', { lineHeight: '1.4' }],
  /** 16 px: card titles. */
  'title-sm': ['1rem', { lineHeight: '1.35' }],
  /** 17 px: settings section titles. */
  title: ['1.0625rem', { lineHeight: '1.35' }],
  /** 18 px: stat values, screen titles. */
  'title-lg': ['1.125rem', { lineHeight: '1.3' }],
  /** 24 px: a gallery's title in its manager. */
  heading: ['1.5rem', { lineHeight: '1.2', letterSpacing: '-0.02em' }],
  /** 26 px: the page greeting. */
  'heading-lg': ['1.625rem', { lineHeight: '1.15', letterSpacing: '-0.02em' }],
  /** 28 px: KPI values. */
  stat: ['1.75rem', { lineHeight: '1.1', letterSpacing: '-0.02em' }],
  /** 12 px uppercase labels. */
  eyebrow: ['0.75rem', { lineHeight: '1.4', letterSpacing: '0.08em' }],
  // The client gallery (ClientGallery.dc.html): display sizes in the gallery's display font.
  /** The cover title: 56–112 px with the viewport. */
  'display-cover': ['clamp(3.5rem, 9vw, 7rem)', { lineHeight: '0.95' }],
  /** 48 px: a page title (Your favorites). */
  'display-lg': ['3rem', { lineHeight: '1.05' }],
  /** 32 px: section titles (a set's name, Sent to the studio). */
  'display-md': ['2rem', { lineHeight: '1.15' }],
  /** 14 px uppercase, wide: the cover's date line. */
  'eyebrow-lg': ['0.875rem', { lineHeight: '1.4', letterSpacing: '0.18em' }],
};

/** Weights beyond Tailwind's (`font-semibold` 600 and `font-bold` 700 stay available). */
export const fontWeight = {
  /** Titles: between semibold and bold (Inter is a variable font). */
  title: '650',
};

/** Font stacks. The CSS variables are set by the app's root layout (next/font); globals.css has fallbacks. */
export const fontFamily = {
  sans: ['var(--font-text)', 'system-ui', 'sans-serif'],
  mono: ['var(--font-mono)', 'ui-monospace', 'monospace'],
  /** A gallery's display face: `[data-gallery-font]` sets `--font-display` (theme/galleryFonts.mjs). */
  display: ['var(--font-display)', 'Georgia', 'serif'],
};

export const borderRadius = {
  /** Fields, segmented control. */
  control: '8px',
  /** Buttons. */
  button: '10px',
  /** Cards. */
  card: '12px',
  /** Dialogs and large panels. */
  panel: '14px',
};

export const boxShadow = {
  /** A raised control (the selected segment). */
  control: '0 1px 2px rgba(0, 0, 0, 0.12)',
  /** The selected tab's underline, in the text colour (`Tabs`). */
  tab: 'inset 0 -2px 0 currentColor',
};

/**
 * Text shadows (`text-shadow-<name>`, a utility the preset adds; Tailwind v3 has none).
 * `photo`: text set straight on a photo (the gallery cover's title), legible on a light patch.
 */
export const textShadow = {
  photo: '0 1px 2px rgba(0, 0, 0, 0.45), 0 2px 18px rgba(0, 0, 0, 0.35)',
};

/** Border widths beyond Tailwind's (`border` 1 px, `border-2`). */
export const borderWidth = {
  /** A selectable pill (`Chip`). */
  chip: '1.5px',
};

export const maxWidth = {
  /** The content column of the studio (beside the sidebar). */
  content: '1264px',
  /** A comfortable reading width. */
  prose: '45rem',
};

/** Fixed widths of the studio shell (`w-sidebar`, `w-drawer`). */
export const width = {
  /** The desktop sidebar. */
  sidebar: '220px',
  /** The mobile navigation drawer (capped at 85vw by the drawer). */
  drawer: '280px',
};

/** Pixel values the components need outside Tailwind (the browser chrome colour). */
export const meta = {
  /** `<meta name="theme-color">`: the page background. */
  themeColor: colors.ground,
};

export const studioTheme = { colors, fontSize, fontWeight, fontFamily, borderRadius, boxShadow, textShadow, borderWidth, maxWidth, width, meta };
export default studioTheme;
