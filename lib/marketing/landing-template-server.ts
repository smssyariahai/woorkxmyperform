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

/**
 * Status trial Master untuk teks landing (Fase 5 audit UI/UX): landing
 * hanya menjanjikan trial 30 hari bila BillingSettings.trialEnabled
 * benar-benar menyala. Kegagalan baca DB = false (jangan janji trial
 * yang belum tentu berlaku), landing tetap tampil.
 */
export async function getLandingTrialEnabled(): Promise<boolean> {
  try {
    const settings = await getBillingSettings();
    return settings.trialEnabled === true;
  } catch {
    return false;
  }
}
