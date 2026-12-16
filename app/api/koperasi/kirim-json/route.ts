// POST /api/koperasi/kirim-json — teruskan JSON pendaftaran anggota ke
// server tujuan. Porting POST /api/pg/koperasi/kirim-json backup
// (src/server/server.ts): tujuan dipilih lewat urlId atau defaultUrlId
// dari setting 'kirim_json' (URL tidak pernah dipercaya dari klien
// mentah), payload dibangun buildAnggotaJson (src/components/koperasi/
// kirimJson.ts), POST server-side supaya tidak terkendala CORS.
// Perbedaan vs backup: timeout 15 detik (backup 30 detik) dan TIDAK ada
// fallback ke urls[0] bila default tidak diset — 400 bila belum ada URL
// yang dikonfigurasi (sesuai kontrak Gelombang 5). Semua user login org
// boleh kirim.
import { prisma } from '@/lib/db';
import { requireAuth, requireModularAccess } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import {
  buildAnggotaJson,
  getKirimJsonSetting,
  mapAnggota,
  photoFileToDataUrl,
} from '@/lib/koperasi/server';
import { pinnedHttpsTransport } from '@/lib/crm/webhooks';
import { validateWebhookUrl } from '@/lib/crm/public-api-meta';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const ctx = await requireAuth();
    await requireModularAccess(ctx, 'koperasi', 'WRITE');
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const anggotaId = typeof body.anggotaId === 'string' ? body.anggotaId : '';
    const urlId = typeof body.urlId === 'string' ? body.urlId : '';
    if (!anggotaId) return apiErr('anggotaId wajib diisi.', 400);

    const row = await prisma.koperasiAnggota.findFirst({
      where: { id: anggotaId, organizationId: ctx.organizationId },
    });
    if (!row) return apiErr('Anggota tidak ditemukan.', 404);

    const setting = await getKirimJsonSetting(ctx.organizationId);
    let entry;
    if (urlId) {
      entry = setting.urls.find((u) => u.id === urlId);
      if (!entry) return apiErr('URL tujuan tidak ditemukan (mungkin sudah dihapus).', 400);
    } else if (setting.defaultUrlId) {
      entry = setting.urls.find((u) => u.id === setting.defaultUrlId);
      if (!entry) return apiErr('URL default tidak ditemukan di daftar.', 400);
    } else {
      return apiErr('Belum ada URL Server yang diatur di Pengaturan Kirim JSON.', 400);
    }

    const dto = mapAnggota(row as any) as Record<string, unknown>;
    const payload = buildAnggotaJson({
      cabang: row.cabang,
      nik: row.nik,
      namaLengkap: row.namaLengkap,
      tempatLahir: row.tempatLahir,
      tanggalLahir: (dto.tanggalLahir as string | null) ?? undefined,
      jenisKelamin: row.jenisKelamin,
      alamatKtp: row.alamatKtp,
      noHp: row.noHp,
      namaIbuKandung: row.namaIbuKandung,
      pekerjaan: row.pekerjaan,
      statusPerkawinan: row.statusPerkawinan,
      penghasilanBulanan: row.penghasilanBulanan,
      tujuanKeanggotaan: row.tujuanKeanggotaan,
      fotoKtp: await photoFileToDataUrl(row.fotoKtpPath),
      fotoAnggota: await photoFileToDataUrl(row.fotoAnggotaPath),
      tandaTangan: await photoFileToDataUrl(row.tandaTanganPath),
      setujuMobileBanking: row.setujuMobileBanking,
      createdAt: row.createdAt.toISOString(),
    });

    // K-11: kirim lewat transport pinned anti-SSRF webhook CRM —
    // HTTPS 443, semua IP DNS publik, koneksi di-pin ke IP
    // tervalidasi, redirect tidak diikuti, body respons dibuang
    // (tidak diteruskan ke client). URL lama yang tidak lolos
    // validator ditolak sebelum data anggota apa pun dikirim.
    const checked = validateWebhookUrl(entry.url);
    if (!checked.ok) {
      return apiErr(
        'URL tujuan lama tidak memenuhi syarat keamanan (wajib HTTPS publik port 443). Minta admin kantor memperbarui URL di Pengaturan Kirim JSON.',
        422,
      );
    }
    try {
      const upstream = await pinnedHttpsTransport({
        url: checked.url,
        body: JSON.stringify(payload),
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'WOORK/1.0' },
        timeoutMs: 15_000,
      });
      return apiOk({
        ok: upstream.statusCode >= 200 && upstream.statusCode < 300,
        status: upstream.statusCode,
        response: '',
        tujuan: entry.judul,
      });
    } catch (e: any) {
      // Pesan transport sudah aman (tanpa detail jaringan internal).
      return apiErr(e?.message || 'Gagal menghubungi server tujuan.', 502);
    }
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengirim JSON.', 500);
  }
}
