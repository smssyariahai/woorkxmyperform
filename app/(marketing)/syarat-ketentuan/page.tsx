import Link from 'next/link';
import { Logo } from '@/components/ui/primitives';

/**
 * Syarat & Ketentuan WOORK — halaman statis (Fase 6).
 * Isinya aturan yang BENAR-BENAR berlaku di WOORK (Bab 7–8 program
 * pendaftaran & langganan): pendaftaran + verifikasi Master, paket,
 * invoice + pembayaran transfer, trial, tenggang, suspensi, dan data.
 * Bila aturan berubah, ubah halaman ini — tautan persetujuan di
 * /register dan wizard publik menunjuk ke sini.
 */
export default function SyaratKetentuanPage() {
  return (
    <div className="min-h-screen bg-canvas px-4 py-10 text-ink sm:px-6">
      <div className="mx-auto max-w-[760px]">
        <Logo />
        <h1 className="mt-6 text-[26px] font-bold">Syarat &amp; Ketentuan WOORK</h1>
        <p className="mt-1 text-sm text-muted">Terakhir diperbarui: 2 Desember 2026.</p>

        <div className="mt-6 space-y-6 text-[14.5px] leading-relaxed">
          <section>
            <h2 className="text-[16px] font-bold">1. Layanan</h2>
            <p className="mt-1">
              WOORK adalah platform operasional bisnis (CRM, inbox omnichannel,
              E-Sign, E-Arsip, HR, dan modul lainnya) yang dipakai per perusahaan
              (tenant). Setiap perusahaan mendapatkan workspace sendiri dengan
              database sendiri.
            </p>
          </section>

          <section>
            <h2 className="text-[16px] font-bold">2. Pendaftaran perusahaan</h2>
            <p className="mt-1">
              Pendaftaran dilakukan oleh penanggung jawab perusahaan dengan data
              yang benar dan dokumen yang sah. Pendaftaran TIDAK langsung aktif:
              Master Administrator WOORK memeriksa data dan dokumen terlebih dahulu
              (verifikasi). Master berhak meminta perbaikan atau menolak pendaftaran
              yang datanya tidak benar atau dokumennya tidak sah. Perusahaan yang
              sama hanya boleh memakai masa trial satu kali (satu NIB, satu kali trial).
            </p>
          </section>

          <section>
            <h2 className="text-[16px] font-bold">3. Akun Master</h2>
            <p className="mt-1">
              Pendaftar menjadi Administrator pertama (Akun Master) perusahaan.
              Akun Master bertanggung jawab atas pengguna, data, dan dokumen di
              workspace perusahaannya, serta menjaga kerahasiaan kata sandinya.
              Kata sandi yang dibuat saat pendaftaran disimpan dalam bentuk hash
              dan tidak pernah ditampilkan kembali.
            </p>
          </section>

          <section>
            <h2 className="text-[16px] font-bold">4. Paket langganan</h2>
            <p className="mt-1">
              Paket terdiri dari tier pengguna, tier storage, dan modul. Harga yang
              berlaku adalah harga di katalog Master pada saat pendaftaran atau
              perubahan paket, ditambah PPN yang berlaku (saat ini 11%). Harga
              khusus (custom) dinegosiasikan langsung dengan Master. Perubahan paket
              dilakukan oleh Master atas permintaan tenant; modul yang tidak aktif
              tidak dapat dipakai (fail-closed).
            </p>
          </section>

          <section>
            <h2 className="text-[16px] font-bold">5. Tagihan &amp; pembayaran</h2>
            <p className="mt-1">
              Invoice diterbitkan sebelum periode berakhir dan dibayar dengan
              transfer bank ke salah satu rekening penampung WOORK. Total transfer
              sudah termasuk kode unik — bayarlah tepat sebesar total yang tertera
              pada invoice agar pembayaran dapat dicocokkan otomatis. Pembayaran
              yang tidak cocok akan masuk antrean rekonsiliasi Master. WOORK tidak
              memakai payment gateway / checkout online.
            </p>
          </section>

          <section>
            <h2 className="text-[16px] font-bold">6. Keterlambatan &amp; suspensi</h2>
            <p className="mt-1">
              Bila invoice belum dibayar sampai akhir periode, langganan masuk masa
              tenggang 14 hari. Bila tetap belum dibayar, workspace ditangguhkan
              (suspended) sampai pembayaran diterima. Tenant yang meminta berhenti
              berlangganan masuk masa retensi 60 hari sebelum data dihapus permanen.
            </p>
          </section>

          <section>
            <h2 className="text-[16px] font-bold">7. Data &amp; dokumen perusahaan</h2>
            <p className="mt-1">
              Perusahaan bertanggung jawab atas kebenaran profil, data pajak, dan
              dokumen legalitasnya. Dokumen identitas (termasuk KTP) hanya dibuka
              oleh Master Administrator untuk keperluan verifikasi. WOORK dapat
              meminta perusahaan melengkapi atau memperbarui dokumen bila diperlukan
              untuk verifikasi.
            </p>
          </section>

          <section>
            <h2 className="text-[16px] font-bold">8. Perubahan ketentuan</h2>
            <p className="mt-1">
              WOORK dapat mengubah ketentuan ini dan akan mengumumkannya kepada
              tenant. Penggunaan layanan setelah perubahan berlaku dianggap
              menyetujui ketentuan yang baru.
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
