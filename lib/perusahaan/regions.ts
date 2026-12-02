// Wilayah administratif Indonesia — API publik emsifa.
// Dipakai dari client (RegionPicker). Cache sederhana di memori per sesi;
// bila fetch gagal, pemanggil memakai fallback input teks (jangan blokir form).
//
// Fase 2 Company Management 2.1 (Q12): snapshot JSON statis provinsi +
// kabupaten/kota (lib/perusahaan/regions-snapshot.json, diambil dari
// emsifa yang sama pada 2026-12-02: 34 provinsi, 514 kabupaten/kota)
// dipakai sebagai fallback bila API emsifa gagal — provinsi/kabupaten
// tetap bisa dipilih. Kecamatan/desa TIDAK ada di snapshot (terlalu
// besar: ~83 ribu desa) — bila emsifa gagal di level itu, pemanggil
// jatuh ke input teks manual seperti sebelumnya. JANGAN isi data dummy:
// snapshot ini data wilayah nyata dari sumber yang sama.

import snapshot from './regions-snapshot.json';

const BASE = 'https://www.emsifa.com/api-wilayah-indonesia/api';

export interface RegionItem {
  id: string;
  name: string;
}

const cache = new Map<string, Promise<RegionItem[]>>();

/** True bila ada panggilan yang terpaksa memakai snapshot (emsifa gagal). */
let snapshotFallbackUsed = false;
export function isRegionSnapshotFallback(): boolean {
  return snapshotFallbackUsed;
}

async function fetchList(url: string): Promise<RegionItem[]> {
  const cached = cache.get(url);
  if (cached) return cached;
  const p = fetch(url, { headers: { Accept: 'application/json' } })
    .then(async (r) => {
      if (!r.ok) throw new Error(`Wilayah: HTTP ${r.status}`);
      const data = (await r.json()) as Array<{ id: string; name: string }>;
      return data.map((d) => ({ id: String(d.id), name: d.name }));
    })
    .catch((e) => {
      cache.delete(url);
      throw e;
    });
  cache.set(url, p);
  return p;
}

function snapshotProvinces(): RegionItem[] {
  return (snapshot.provinces as Array<{ id: string; name: string }>).map(
    (d) => ({ id: String(d.id), name: d.name }),
  );
}

function snapshotRegencies(provinceId: string): RegionItem[] {
  const list = (snapshot.regencies as Record<string, Array<{ id: string; name: string }>>)[
    provinceId
  ];
  return (list ?? []).map((d) => ({ id: String(d.id), name: d.name }));
}

export async function getProvinces(): Promise<RegionItem[]> {
  const url = `${BASE}/provinces.json`;
  try {
    return await fetchList(url);
  } catch {
    // Fallback Q12: snapshot statis (data nyata emsifa 2026-12-02).
    // Hasil fallback di-cache supaya kegagalan jaringan tidak dicoba
    // ulang di setiap render.
    snapshotFallbackUsed = true;
    const fallback = Promise.resolve(snapshotProvinces());
    cache.set(url, fallback);
    return fallback;
  }
}

export async function getRegencies(provinceId: string): Promise<RegionItem[]> {
  const url = `${BASE}/regencies/${provinceId}.json`;
  try {
    return await fetchList(url);
  } catch {
    // Fallback Q12: snapshot statis; [] bila provinsi tidak ada di snapshot
    // (pemanggil tetap bisa isi manual).
    snapshotFallbackUsed = true;
    const fallback = Promise.resolve(snapshotRegencies(provinceId));
    cache.set(url, fallback);
    return fallback;
  }
}

export function getDistricts(regencyId: string): Promise<RegionItem[]> {
  return fetchList(`${BASE}/districts/${regencyId}.json`);
}

export function getVillages(districtId: string): Promise<RegionItem[]> {
  return fetchList(`${BASE}/villages/${districtId}.json`);
}
