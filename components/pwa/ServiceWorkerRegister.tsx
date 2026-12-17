'use client';

import { useEffect } from 'react';

/**
 * Daftarkan service worker minimal (/sw.js) untuk syarat installable
 * PWA/TWA. SW-nya network-only (tidak meng-cache apa pun), jadi
 * registrasi ini tidak mengubah perilaku aplikasi. Gagal daftar
 * (browser lama / konteks tidak aman) diabaikan diam-diam.
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      /* abaikan — aplikasi tetap jalan tanpa SW */
    });
  }, []);
  return null;
}
