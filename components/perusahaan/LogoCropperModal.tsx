'use client';

// Crop logo perusahaan — cropperjs (pola components/koperasi/
// SignatureEditorModal.tsx: new Cropper(img, {...}) + destroy saat
// tutup). Rasio 1:1 (logo persegi), output canvas 512x512.
// Kompresi otomatis yang sudah ada (lib/perusahaan/compress.ts, maks
// 2 MB) tetap jalan SETELAH crop, di pemanggil (CompanyInfoTab).

import { useEffect, useRef, useState } from 'react';
import Cropper from 'cropperjs';
import 'cropperjs/dist/cropper.css';
import { Modal } from '@/components/ui/modal';

export function LogoCropperModal({
  file,
  onSave,
  onClose,
}: {
  /** File gambar yang dipilih (drag-drop / file picker). */
  file: File;
  /** Blob hasil crop (PNG bila sumber PNG, selain itu JPEG). */
  onSave: (blob: Blob, fileName: string) => void;
  onClose: () => void;
}) {
  const [src, setSrc] = useState('');
  const [saving, setSaving] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const cropperRef = useRef<Cropper | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => {
      cropperRef.current?.destroy();
      cropperRef.current = null;
      URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  function initCropper() {
    const img = imgRef.current;
    if (!img || cropperRef.current) return;
    cropperRef.current = new Cropper(img, {
      viewMode: 1,
      dragMode: 'move',
      aspectRatio: 1,
      autoCropArea: 0.9,
      restore: false,
      guides: true,
      center: true,
      highlight: false,
      cropBoxMovable: true,
      cropBoxResizable: true,
      toggleDragModeOnDblclick: false,
      minCropBoxWidth: 64,
      minCropBoxHeight: 64,
    });
  }

  function handleClose() {
    cropperRef.current?.destroy();
    cropperRef.current = null;
    onClose();
  }

  function saveCrop() {
    const cropper = cropperRef.current;
    if (!cropper || saving) return;
    setSaving(true);
    try {
      const canvas = cropper.getCroppedCanvas({ width: 512, height: 512 });
      if (!canvas) throw new Error('Gagal memotong gambar.');
      const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      canvas.toBlob(
        (blob) => {
          setSaving(false);
          if (!blob) {
            return;
          }
          const name =
            file.name.replace(/\.[^.]+$/, '') + (type === 'image/png' ? '.png' : '.jpg');
          cropperRef.current?.destroy();
          cropperRef.current = null;
          onSave(blob, name);
        },
        type,
        0.92,
      );
    } catch {
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={handleClose} title="Atur Logo Perusahaan" wide>
      <div className="space-y-3">
        <p className="text-[13px] text-muted">
          Seret / geser gambar dan ubah ukuran kotak potong. Logo disimpan persegi (1:1),
          maksimal 512 × 512 px.
        </p>
        <div className="max-h-[55vh] overflow-hidden rounded-input border border-line bg-slate-100 dark:bg-slate-800">
          {src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              ref={imgRef}
              src={src}
              alt="Logo untuk dipotong"
              className="max-h-[55vh] w-full object-contain"
              onLoad={initCropper}
            />
          ) : (
            <p className="p-6 text-center text-sm text-muted">Memuat gambar…</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn-secondary !py-2 !px-3 text-[13px]"
            onClick={() => cropperRef.current?.zoom(0.1)}
          >
            Perbesar +
          </button>
          <button
            type="button"
            className="btn-secondary !py-2 !px-3 text-[13px]"
            onClick={() => cropperRef.current?.zoom(-0.1)}
          >
            Perkecil −
          </button>
          <button
            type="button"
            className="btn-secondary !py-2 !px-3 text-[13px]"
            onClick={() => cropperRef.current?.rotate(-90)}
          >
            Putar −90°
          </button>
          <button
            type="button"
            className="btn-secondary !py-2 !px-3 text-[13px]"
            onClick={() => cropperRef.current?.rotate(90)}
          >
            Putar +90°
          </button>
          <button
            type="button"
            className="btn-secondary !py-2 !px-3 text-[13px]"
            onClick={() => cropperRef.current?.reset()}
          >
            Reset
          </button>
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          <button type="button" className="btn-primary" onClick={saveCrop} disabled={saving}>
            {saving ? 'Memproses…' : 'Gunakan Logo Ini'}
          </button>
          <button type="button" className="btn-secondary" onClick={handleClose}>
            Batal
          </button>
        </div>
      </div>
    </Modal>
  );
}
