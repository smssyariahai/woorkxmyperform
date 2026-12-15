import { getBillingSettings } from '@/lib/pricing-catalog';
import {
  normalizeLandingTemplate,
  type LandingTemplateKey,
} from './landing-templates';

/**
 * Baca template landing aktif dari BillingSettings master.
 * Kegagalan database tidak boleh menjatuhkan landing publik: fallback Klasik.
 */
export async function getActiveLandingTemplate(): Promise<LandingTemplateKey> {
  try {
    const settings = await getBillingSettings();
    return normalizeLandingTemplate(settings.landingTemplate);
  } catch {
    return normalizeLandingTemplate(null);
  }
}
