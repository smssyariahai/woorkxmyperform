import Link from 'next/link';
import { Logo } from '@/components/ui/primitives';

/**
 * Kebijakan Privasi WOORK — halaman statis (Fase 6).
 * Menjelaskan data yang dikumpulkan saat pendaftaran/penggunaan WOORK,
 * untuk apa dipakai, siapa yang bisa melihatnya, dan hak pengguna.
 * Tautan persetujuan di /register dan wizard publik menunjuk ke sini.
 */
export default function KebijakanPrivasiPage() {
  return (
    <div className="min-h-screen bg-canvas px-4 py-10 text-ink sm:px-6">
      <div className="mx-auto max-w-[760px]">
        <Logo />
        <h1 className="mt-6 text-[26px] font-bold">Kebijakan Privasi WOORK</h1>
        <p className="mt-1 text-sm text-muted">Terakhir diperbarui: 2 Desember 2026.</p>

        <div className="mt-6 space-y-6 text-[14.5px] leading-relaxed">
          <section>
            <h2 className="text-[16px] font-bold">1. Data yang kami kumpulkan</h2>
            <p className="mt-1">
              Saat pendaftaran kami mengumpulkan data perusahaan (nama, alamat, kota,
              telepon, bidang usaha, bentuk badan usaha, NIB bila ada), data
              penanggung jawab dan Administrator pertama (nama, jabatan, email,
              nomor HP/WhatsApp), pilihan paket, serta dokumen verifikasi (identitas
              perusahaan, KTP penanggung jawab, NPWP, dan dokumen pendukung). Saat
              memakai layanan, kami juga menyimpan data operasional perusahaan di
              workspace-nya (pelanggan, percakapan, dokumen, dan sejenisnya).
            </p>
          </section>

          <section>
            <h2 className="text-[16px] font-bold">2. Untuk apa data dipakai</h2>
            <p className="mt-1">
              Data dipakai untuk memverifikasi pendaftaran, membuat dan mengelola
              workspace perusahaan, menjalankan langganan dan penagihan (termasuk
              pencocokan pembayaran), serta memberikan dukungan. Data tidak dipakai
              untuk keperluan lain tanpa persetujuan.
            </p>
          </section>

          <section>
            <h2 className="text-[16px] font-bold">3. Siapa yang bisa melihat data</h2>
            <p className="mt-1">
              Data operasional perusahaan hanya dapat diakses pengguna workspace
              perusahaan itu sendiri. Dokumen identitas (termasuk KTP penanggung
              jawab) hanya dibuka oleh Master Administrator untuk keperluan
              verifikasi pendaftaran dan verifikasi perusahaan. WOORK tidak menjual
              atau membagikan data perusahaan kepada pihak ketiga untuk pemasaran.
            </p>
          </section>

          <section>
            <h2 className="text-[16px] font-bold">4. Kata sandi &amp; keamanan</h2>
            <p className="mt-1">
              Kata sandi disimpan dalam bentuk hash (bcrypt) dan tidak pernah
              ditampilkan kembali, termasuk oleh Master. Pengguna bertanggung jawab
              menjaga kerahasiaan kata sandinya dan segera menggantinya bila diduga
              bocor (lewat lupa-password). Akses ke data sensitif dicatat dalam log
              audit.
            </p>
          </section>

          <section>
            <h2 className="text-[16px] font-bold">5. Penyimpanan &amp; penghapusan</h2>
            <p className="mt-1">
              Data perusahaan disimpan di database tenant perusahaan itu sendiri dan
              di database Master untuk keperluan pendaftaran, penagihan, dan audit.
              Bila tenant berhenti berlangganan, data masuk masa retensi 60 hari
              sebelum dihapus permanen. Dokumen pendaftaran yang ditolak dapat
              dihapus atas permintaan.
            </p>
          </section>

          <section>
            <h2 className="text-[16px] font-bold">6. Hak Anda</h2>
            <p className="mt-1">
              Anda dapat meminta salinan, perbaikan, atau penghapusan data pribadi
              Anda dengan menghubungi Master Administrator WOORK. Permintaan
              penghapusan data yang masih dibutuhkan untuk penagihan atau kewajiban
              hukum akan diproses setelah kewajiban tersebut selesai.
            </p>
          </section>

          <section>
            <h2 className="text-[16px] font-bold">7. Perubahan kebijakan</h2>
            <p className="mt-1">
              Kebijakan ini dapat diperbarui dan perubahan material akan diumumkan
              kepada tenant sebelum berlaku.
            </p>
          </section>
        </div>

        <p className="mt-8 text-[13px] text-muted">
          Kembali ke{' '}
          <Link href="/register" className="font-semibold text-brand hover:underline">
            pendaftaran
          </Link>{' '}
          atau{' '}
          <Link href="/" className="font-semibold text-brand hover:underline">
            beranda WOORK
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
