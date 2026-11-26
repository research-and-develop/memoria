/**
 * A downloaded QR code's two colours (plan p05 T5.13, Open question 16f): black modules on white,
 * whatever the screen theme, because scanners and print need the strongest contrast. Colours live
 * here, the theme directory (guard no-raw-colors); `apps/web/src/lib/qr/qrImage.ts` draws with them.
 * The QR shown on screen uses the studio's roles (`fill-ink` on `fill-surface`).
 */
export const QR_INKS = Object.freeze({ dark: '#000000', light: '#FFFFFF' });
