// Smart Autocomplete — util murni: normalisasi, ranking, fuzzy ringan,
// highlight. Dipakai `components/ui/SmartAutocomplete.tsx` (Fase 1
// Company Management 2.1). Tidak ada request jaringan di sini: data
// dimuat sekali oleh pemanggil (lihat lib/perusahaan/master-data.ts).

export interface SmartOption {
  id: string;
  /** Teks yang ditampilkan + dipakai untuk highlight. */
  label: string;
  /** Nilai yang disimpan (mis. code industri `KOPERASI_SIMPAN_PINJAM_SYARIAH`). */
  value: string;
  aliases?: string[];
  keywords?: string[];
  category?: string;
  disabled?: boolean;
}

/** Nilai sentinel saat user memilih "Lainnya… (Ketik Sendiri)". */
export const CUSTOM_OPTION_VALUE = '__custom__';

/** Normalisasi teks pencarian: huruf kecil, tanpa diakritik, spasi tunggal. */
export function normalizeSearchText(v: string): string {
  return v
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Jarak edit Levenshtein (untuk kata pendek; query sudah dinormalisasi). */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(
        prev[j] + 1,
        prev[j - 1] + 1,
        diag + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** True bila semua karakter `query` muncul berurutan di `text`. */
export function isSubsequence(query: string, text: string): boolean {
  let qi = 0;
  for (let ti = 0; ti < text.length && qi < query.length; ti++) {
    if (text[ti] === query[qi]) qi++;
  }
  return qi === query.length;
}

export interface RankedOption {
  option: SmartOption;
  score: number;
  /** Alias yang cocok (ditampilkan sebagai petunjuk di bawah label). */
  matchedAlias?: string;
}

/**
 * Ranking: exact label > prefix label > alias exact > partial label >
 * keyword > alias partial > fuzzy (subsequence / edit-distance ≤ 2).
 * Fuzzy TIDAK pernah dipilih otomatis — hasil fuzzy hanya muncul di
 * daftar dan butuh klik/Enter eksplisit dari user (lihat komponen).
 * Query kosong → semua opsi terurut label (dibatasi `limit` oleh pemanggil).
 */
export function rankOptions(
  options: readonly SmartOption[],
  rawQuery: string,
  limit = 100,
): RankedOption[] {
  const query = normalizeSearchText(rawQuery);
  if (!query) {
    return [...options]
      .sort((a, b) => a.label.localeCompare(b.label, 'id'))
      .slice(0, limit)
      .map((option) => ({ option, score: 0 }));
  }
  const qWords = query.split(' ');
  const scored: RankedOption[] = [];
  for (const option of options) {
    const label = normalizeSearchText(option.label);
    const aliases = (option.aliases ?? []).map(normalizeSearchText);
    const keywords = (option.keywords ?? []).map(normalizeSearchText);
    let score = -1;
    let matchedAlias: string | undefined;
    if (label === query) score = 100;
    else if (label.startsWith(query)) score = 90;
    else if (aliases.some((a) => a === query)) {
      score = 80;
      matchedAlias = option.aliases?.[aliases.findIndex((a) => a === query)];
    } else if (label.includes(query)) score = 70;
    else if (keywords.some((k) => k.includes(query) || query.includes(k))) score = 60;
    else if (aliases.some((a) => a.includes(query))) {
      score = 55;
      matchedAlias = option.aliases?.[aliases.findIndex((a) => a.includes(query))];
    } else if (qWords.length > 1 && qWords.every((w) => label.includes(w))) score = 50;
    else if (query.length >= 3) {
      // Fuzzy ringan: subsequence DI DALAM satu kata label/alias, atau
      // typo 1–2 huruf pada satu kata label. Subsequence lintas kata
      // sengaja TIDAK dipakai (terlalu longgar — mis. "bank" cocok ke
      // "bursa karbon").
      const labelWords = label.split(' ');
      const aliasWords = aliases.flatMap((a) => a.split(' '));
      const fuzzy =
        labelWords.some((w) => isSubsequence(query, w)) ||
        labelWords.some((w) => w.length >= 4 && levenshtein(query, w) <= 2) ||
        aliasWords.some((w) => isSubsequence(query, w));
      if (fuzzy) {
        score = 40;
        const ai = aliases.findIndex((a) => a.split(' ').some((w) => isSubsequence(query, w)));
        if (ai >= 0) matchedAlias = option.aliases?.[ai];
      }
    }
    if (score >= 0) scored.push({ option, score, matchedAlias });
  }
  scored.sort(
    (a, b) => b.score - a.score || a.option.label.localeCompare(b.option.label, 'id'),
  );
  return scored.slice(0, limit);
}

export interface HighlightPart {
  text: string;
  match: boolean;
}

/** Bagi label menjadi segmen cocok / tidak cocok terhadap query (untuk <mark>). */
export function highlightParts(label: string, rawQuery: string): HighlightPart[] {
  const q = rawQuery.trim();
  if (!q) return [{ text: label, match: false }];
  const lower = label.toLowerCase();
  const needle = q.toLowerCase();
  const idx = lower.indexOf(needle);
  if (idx < 0) return [{ text: label, match: false }];
  const parts: HighlightPart[] = [];
  if (idx > 0) parts.push({ text: label.slice(0, idx), match: false });
  parts.push({ text: label.slice(idx, idx + q.length), match: true });
  if (idx + q.length < label.length)
    parts.push({ text: label.slice(idx + q.length), match: false });
  return parts;
}
