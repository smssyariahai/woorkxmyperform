'use client';

// Pemilih label pelanggan bersama CRM (form pelanggan) + Inbox (panel
// kanan percakapan) — Fase 1, 2026-12-11. Nilai = daftar NAMA label;
// saran diambil dari katalog kantor (/api/tags?for=...), label baru cukup
// diketik lalu Enter/koma (dibuat server saat disimpan).
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

const MAX_TAGS = 20;

export function TagPicker({
  value,
  onChange,
  surface,
  placeholder = 'Ketik label lalu Enter…',
}: {
  value: string[];
  onChange: (tags: string[]) => void;
  surface: 'crm' | 'inbox';
  placeholder?: string;
}) {
  const [draft, setDraft] = useState('');
  const [catalog, setCatalog] = useState<string[]>([]);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/tags?for=${surface}`)
      .then((r) => r.json())
      .then((j) => {
        if (alive && j.success) setCatalog(j.data.map((t: { name: string }) => t.name));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [surface]);

  function add(name: string) {
    const clean = name.trim().slice(0, 50);
    if (!clean) return;
    if (value.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setDraft('');
      return;
    }
    if (value.length >= MAX_TAGS) return;
    onChange([...value, clean]);
    setDraft('');
  }

  function remove(name: string) {
    onChange(value.filter((t) => t !== name));
  }

  const suggestions = catalog.filter(
    (name) =>
      !value.some((t) => t.toLowerCase() === name.toLowerCase()) &&
      (draft.trim() === '' || name.toLowerCase().includes(draft.trim().toLowerCase())),
  );

  return (
    <div>
      <div
        className={cn(
          'input flex min-h-[42px] flex-wrap items-center gap-1.5 !py-1.5 cursor-text',
          focused && 'ring-2 ring-brand/30 border-brand',
        )}
        onClick={() => inputRef.current?.focus()}
      >
        {value.map((name) => (
          <span
            key={name}
            className="inline-flex items-center gap-1 rounded-full bg-brand-50 dark:bg-brand-900/25 px-2.5 py-1 text-[12px] font-semibold text-brand"
          >
            {name}
            <button
              type="button"
              aria-label={`Lepas label ${name}`}
              className="text-brand/60 hover:text-brand"
              onClick={(e) => {
                e.stopPropagation();
                remove(name);
              }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            if (draft.trim()) add(draft);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              add(draft);
            } else if (e.key === 'Backspace' && draft === '' && value.length > 0) {
              remove(value[value.length - 1]);
            }
          }}
          placeholder={value.length === 0 ? placeholder : ''}
          className="min-w-[120px] flex-1 bg-transparent text-[13.5px] text-ink outline-none placeholder:text-muted"
        />
      </div>
      {focused && suggestions.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {suggestions.slice(0, 12).map((name) => (
            <button
              key={name}
              type="button"
              className="rounded-full border border-line px-2.5 py-1 text-[12px] font-medium text-muted hover:border-brand hover:text-brand"
              onMouseDown={(e) => {
                e.preventDefault();
                add(name);
              }}
            >
              + {name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
