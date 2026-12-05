// Urutan + pembagian Modul Favorit Sidebar — fungsi MURNI (tanpa impor server),
// dipakai Sidebar (client) maupun API/modal agar keduanya menghitung sama.
//
// Aturan (2026-12-05):
// - Default (belum pernah disimpan, saved = null): SEMUA modul yang diizinkan,
//   dalam urutan default MODULAR_MODULES — state awal modal "Lainnya (0)".
// - Bila sudah disimpan: favorit = irisan array tersimpan dengan modul yang
//   diizinkan, dalam urutan tersimpan; sisanya masuk "Lainnya" dalam urutan
//   default. Modul baru yang belum ada di array tersimpan masuk "Lainnya".
// - Kunci yang difavoritkan tapi saat ini TIDAK diizinkan TIDAK tampil di
//   sidebar/modal, tapi TETAP tersimpan di array (muncul lagi bila izin kembali).
import { MODULAR_MODULES, type ModularKey } from './modular';

const DEFAULT_ORDER = new Map<ModularKey, number>(MODULAR_MODULES.map((m, i) => [m.key, i]));

/** Urutan default: urutan MODULAR_MODULES. */
export function defaultFavoriteKeys(allowed: readonly ModularKey[]): ModularKey[] {
  return [...allowed].sort((a, b) => (DEFAULT_ORDER.get(a) ?? 99) - (DEFAULT_ORDER.get(b) ?? 99));
}

export function resolveFavorites(
  saved: readonly string[] | null | undefined,
  allowed: readonly ModularKey[],
): { favorites: ModularKey[]; others: ModularKey[] } {
  if (!saved) return { favorites: defaultFavoriteKeys(allowed), others: [] };
  const allowedSet = new Set<ModularKey>(allowed);
  const favorites: ModularKey[] = [];
  for (const k of saved) {
    const key = k as ModularKey;
    if (allowedSet.has(key) && !favorites.includes(key)) favorites.push(key);
  }
  const favSet = new Set(favorites);
  return {
    favorites,
    others: defaultFavoriteKeys(allowed.filter((k) => !favSet.has(k))),
  };
}
