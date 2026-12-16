import { isValidCronSecret } from '@/lib/cron-auth'; // K-45
import { apiOk, apiErr } from '@/lib/utils';
import { processDueCampaigns } from '@/lib/campaigns/sender';

export const dynamic = 'force-dynamic';

/**
 * POST /api/campaigns/process-due — dipanggil cron tiap beberapa menit.
 * Mengirim campaign terjadwal yang sudah jatuh tempo + memulihkan yang macet.
 * Diamankan dengan CRON_SECRET (header x-cron-secret).
 */
export async function POST(req: Request) {
  try {
    if (!isValidCronSecret(req)) return apiErr('Unauthorized.', 401);

    const result = await processDueCampaigns();
    return apiOk(result);
  } catch (e: any) {
    return apiErr('Gagal memproses campaign terjadwal.', 500);
  }
}
