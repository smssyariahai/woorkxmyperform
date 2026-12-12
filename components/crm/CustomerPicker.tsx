'use client';

// Pemilih pelanggan dengan pencarian — dipakai modal Buat Lead (kanban)
// dan Buat Deal (kanban/detail). Sumber: GET /api/customers?q= (CRM_VIEW).
import { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import { maskPhone } from '@/lib/utils';

export interface PickedCustomer {
  id: string;
  name: string;
  company: string | null;
  phone: string | null;
}

export function CustomerPicker({
  value,
  onChange,
}: {
  value: PickedCustomer | null;
  onChange: (customer: PickedCustomer | null) => void;
}) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<PickedCustomer[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (value || q.trim().length < 2) {
      setResults([]);
      return;
    }
    let alive = true;
    setSearching(true);
    const t = setTimeout(() => {
      fetch(`/api/customers?q=${encodeURIComponent(q.trim())}&perPage=8`)
        .then((r) => r.json())
        .then((j) => {
          if (alive && j.success) setResults(j.data.items);
        })
        .catch(() => {})
        .finally(() => {
          if (alive) setSearching(false);
        });
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q, value]);

  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-3.5 py-2.5">
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-semibold text-ink">{value.name}</span>
          <span className="block truncate text-[12px] text-muted">
            {[value.company, maskPhone(value.phone)].filter(Boolean).join(' · ') || '-'}
          </span>
        </span>
        <button
          type="button"
          className="shrink-0 text-[12.5px] font-medium text-brand hover:underline"
          onClick={() => {
            onChange(null);
            setQ('');
          }}
        >
          Ganti
        </button>
      </div>
    );
  }

  return (
    <div>
      <Input
        placeholder="Cari nama, telepon, email, perusahaan…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {q.trim().length >= 2 && (
        <div className="mt-2 max-h-56 overflow-y-auto rounded-xl border border-line divide-y divide-line/60">
          {searching && <p className="px-3.5 py-2.5 text-[12.5px] text-muted">Mencari…</p>}
          {!searching && results.length === 0 && (
            <p className="px-3.5 py-2.5 text-[12.5px] text-muted">Tidak ada pelanggan yang cocok.</p>
          )}
          {results.map((c) => (
            <button
              key={c.id}
              type="button"
              className="block w-full px-3.5 py-2.5 text-left hover:bg-canvas"
              onClick={() => onChange(c)}
            >
              <span className="block truncate text-[13px] font-semibold text-ink">{c.name}</span>
              <span className="block truncate text-[12px] text-muted">
                {[c.company, maskPhone(c.phone)].filter(Boolean).join(' · ') || '-'}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
