// components/absensi/SelfieCapture.tsx — varian ringan CameraCapture
// (koperasi) khusus selfie absensi: kamera DEPAN (facingMode "user",
// pratinjau mirror), tanpa crop KTP dan tanpa torch. Pratinjau + Ambil Ulang
// + Konfirmasi; bila kamera ditolak/tidak ada, fallback galeri (diizinkan
// dan dicatat — lihat teks di bawah tombol galeri).
//
// Foto yang disimpan = seperti yang terlihat di pratinjau (mirror), jadi
// pengguna tidak kaget melihat hasilnya terbalik. Stream dimatikan saat
// pratinjau/tutup. Hasil: File JPEG (canvas.toBlob 0.92); kompresi profil
// SELFIE dilakukan pemanggil (CheckInCard) sebelum upload.
'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Image as ImageIcon, RefreshCcw, X } from 'lucide-react';

interface SelfieCaptureProps {
  open: boolean;
  /** Judul modal, mis. "Foto Selfie — Check In". */
  title: string;
  onClose: () => void;
  /** Foto hasil jepret ATAU pilihan galeri, sebagai File JPEG. */
  onCapture: (file: File) => void;
}

export const SelfieCapture: React.FC<SelfieCaptureProps> = ({ open, title, onClose, onCapture }) => {
  const [stage, setStage] = useState<'camera' | 'preview' | 'error'>('camera');
  const [error, setError] = useState('');
  const [fromGallery, setFromGallery] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const capturedImgRef = useRef<HTMLImageElement | null>(null);

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const startCamera = useCallback(async () => {
    setError('');
    setStage('camera');
    stopStream();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 1280 } },
        audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play().catch(() => {});
      }
    } catch (err: unknown) {
      const name = (err as { name?: string } | null)?.name;
      setError(
        name === 'NotAllowedError'
          ? 'Izin kamera ditolak. Izinkan akses kamera di browser, atau pilih foto dari galeri.'
          : 'Kamera tidak bisa dibuka di perangkat ini. Silakan pilih foto dari galeri.'
      );
      setStage('error');
    }
  }, [stopStream]);

  useEffect(() => {
    if (!open) return;
    setStage('camera');
    setFromGallery(false);
    void startCamera();
    return () => stopStream();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const drawPreview = (img: HTMLImageElement) => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(img, 0, 0);
  };

  useEffect(() => {
    if (stage === 'preview' && capturedImgRef.current) drawPreview(capturedImgRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage]);

  const capture = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    // Mirror frame agar hasil = yang terlihat di pratinjau (kamera depan).
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    const img = new Image();
    img.onload = () => {
      capturedImgRef.current = img;
      setFromGallery(false);
      stopStream();
      setStage('preview');
      requestAnimationFrame(() => drawPreview(img));
    };
    img.src = dataUrl;
  };

  const retake = () => {
    setFromGallery(false);
    void startCamera();
  };

  const confirmPhoto = () => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        onCapture(new File([blob], 'selfie.jpg', { type: 'image/jpeg' }));
      },
      'image/jpeg',
      0.92
    );
  };

  /** Pilihan galeri masuk jalur yang sama (pratinjau dulu, lalu konfirmasi). */
  const onGalleryPick = (f: File | undefined) => {
    if (!f) return;
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      capturedImgRef.current = img;
      setFromGallery(true);
      stopStream();
      setStage('preview');
      requestAnimationFrame(() => drawPreview(img));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setError('File yang dipilih bukan gambar yang bisa dibaca. Pilih foto lain.');
      setStage('error');
    };
    img.src = url;
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] flex flex-col bg-black">
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          onGalleryPick(f);
        }}
      />

      {stage === 'error' ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
          <p className="text-sm leading-relaxed text-white">{error}</p>
          <button
            type="button"
            onClick={() => galleryInputRef.current?.click()}
            className="rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white"
          >
            Pilih dari Galeri
          </button>
          <p className="max-w-xs text-[11px] leading-relaxed text-white/60">
            Foto dari galeri tetap diterima sebagai selfie absensi.
          </p>
          <button type="button" onClick={onClose} className="text-sm text-white/70 underline">
            Tutup
          </button>
        </div>
      ) : stage === 'preview' ? (
        <>
          <div className="flex items-center justify-between px-4 pb-2 pt-4">
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white"
            >
              <X size={22} />
            </button>
            <span className="text-sm font-medium text-white">Pratinjau Selfie</span>
            <span className="w-10" />
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center p-4">
            <canvas ref={previewCanvasRef} className="max-h-full max-w-full rounded-lg" />
          </div>
          {fromGallery && (
            <p className="px-4 pb-1 text-center text-[12px] text-white/70">
              Foto dipilih dari galeri (bukan dari kamera).
            </p>
          )}
          <div className="bg-black/50 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
            <button
              type="button"
              onClick={retake}
              className="mb-2 flex w-full items-center justify-center gap-2 rounded-xl border border-white/30 py-2.5 text-sm font-semibold text-white"
            >
              <RefreshCcw size={16} /> Ambil Ulang
            </button>
            <button
              type="button"
              onClick={confirmPhoto}
              className="w-full rounded-xl bg-brand py-3 text-sm font-bold text-white shadow"
            >
              Konfirmasi Foto
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="relative min-h-0 flex-1 overflow-hidden bg-black">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="absolute inset-0 h-full w-full object-cover"
              style={{ transform: 'scaleX(-1)' }}
            />
            <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between p-4 pt-[max(1rem,env(safe-area-inset-top))]">
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup kamera"
                className="flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white"
              >
                <X size={22} />
              </button>
              <span className="rounded-full bg-black/50 px-3 py-1 text-[12px] font-medium text-white">{title}</span>
              <span className="w-10" />
            </div>
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
              <div className="h-64 w-48 rounded-full border-2 border-dashed border-white/60" />
            </div>
            <p className="absolute inset-x-0 bottom-3 z-10 text-center text-[12px] text-white/80">
              Posisikan wajah di dalam lingkaran
            </p>
          </div>
          <div className="bg-black/60 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
            <div className="flex items-center justify-between px-8 py-2">
              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                aria-label="Pilih dari galeri"
                className="flex h-12 w-12 items-center justify-center rounded-full bg-white/20 text-white"
              >
                <ImageIcon size={22} />
              </button>
              <button
                type="button"
                onClick={capture}
                aria-label="Ambil foto selfie"
                className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-white bg-white/25 transition active:scale-95"
              >
                <Camera size={30} className="text-white" />
              </button>
              <span className="w-12" />
            </div>
            <p className="pb-1 text-center text-[11px] text-white/60">
              Kamera depan · bila kamera tidak tersedia, pakai tombol galeri
            </p>
          </div>
        </>
      )}
    </div>
  );
};

export default SelfieCapture;
