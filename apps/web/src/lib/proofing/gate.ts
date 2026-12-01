import { allowedSizes } from '../downloads/rights';
import { downloadMode, proofingOn, type GallerySettings } from '../galleries/gallerySettings';

/**
 * Which visitor features a published gallery opens (plan p07 D7.2, p09 D9.4): hearts (`proofing`) and
 * downloads (a mode that offers a size for its purpose). Identify accepts a visitor when EITHER is open;
 * each visitor route asks for the one it serves (`requireVisitor`'s `feature`). IMPORT-FREE.
 */
export type VisitorFeature = 'proofing' | 'downloads' | 'any';

export function visitorFeatures(settings: Pick<GallerySettings, 'proofing' | 'downloads'>, purpose: 'selection' | 'sharing'): { proofing: boolean; downloads: boolean } {
  return { proofing: proofingOn(settings, purpose), downloads: allowedSizes(downloadMode(settings, purpose), purpose).length > 0 };
}

export function featureOpen(settings: Pick<GallerySettings, 'proofing' | 'downloads'>, purpose: 'selection' | 'sharing', feature: VisitorFeature): boolean {
  const open = visitorFeatures(settings, purpose);
  return feature === 'any' ? open.proofing || open.downloads : open[feature];
}
