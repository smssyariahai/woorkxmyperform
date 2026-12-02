// Shim kompatibilitas — implementasi kompresi client-side pindah ke
// ./compress-client.ts (Fase 3 Company Management 2.1, Q6:
// browser-image-compression + Web Worker + progress/cancel + EXIF +
// profil A-D). Import lama `compressImage` dari file ini tetap jalan.
export * from './compress-client';
