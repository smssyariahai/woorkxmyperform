// Lightbox foto selfie — perbesar foto tanpa meninggalkan halaman (Fase 3).
// Mengikuti pola lightbox yang sudah ada di app/(dashboard)/koperasi/anggota:
// backdrop hitam, klik backdrop menutup, tombol tutup + unduh di kanan atas,
// gambar object-contain maks 90vh. Tambahan: tutup dengan Esc.
'use client';

import { useEffect } from 'react';
import { X, Download } from 'lucide-react';

export function PhotoLightbox({
  src,
  label,
  onClose,
}: {
  src: string;
  label: string;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Nama file untuk unduhan: ambil dari query `path=absensi/<file>` bila ada.
  let downloadName = 'foto-selfie';
  try {
    const pathParam = new URL(src, 'http://localhost').searchParams.get('path');
    if (pathParam) downloadName = pathParam.split('/').pop() ?? downloadName;
  } catch {
    // Biarkan nama default.
  }

  return (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={label}
    >
      <div className="absolute right-3 top-3 flex gap-2">
        <a
          href={src}
          download={downloadName}
          className="rounded-full bg-white p-2.5 text-slate-700 shadow hover:bg-slate-100"
          title="Unduh foto"
          aria-label={`Unduh ${label}`}
          onClick={(e) => e.stopPropagation()}
        >
          <Download size={18} />
        </a>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full bg-white p-2.5 text-slate-700 shadow hover:bg-slate-100"
          title="Tutup"
          aria-label="Tutup"
        >
          <X size={18} />
        </button>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={label}
        className="max-h-[90vh] max-w-full rounded-xl object-contain"
        onClick={(e) => e.stopPropagation()}
      />
    </div>
  );
}
