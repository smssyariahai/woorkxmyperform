// SmartAutocomplete — Combobox reusable (Fase 1 Company Management 2.1).
// Headless UI Combobox + Tailwind mengikuti design system WOORK (class
// `.input`). Data dimuat sekali oleh pemanggil (lihat
// lib/perusahaan/master-data.ts) — komponen ini HANYA memfilter lokal,
// tidak pernah request per keystroke (spec §10.4).
//
// Perilaku penting:
// - Ranking exact > prefix > alias exact > partial > keyword > fuzzy
//   (lihat lib/perusahaan/autocomplete.ts).
// - Hasil FUZZY tidak pernah terpilih otomatis: hasil fuzzy dirender di
//   seksi "Hasil mirip" sebagai tombol biasa (bukan ComboboxOption),
//   sehingga Enter / panah keyboard tidak bisa memilihnya — hanya klik
//   eksplisit. Headless UI v2 mengaktifkan opsi pertama saat daftar
//   dibuka, jadi fuzzy TIDAK BOLEH jadi ComboboxOption.
// - Keyboard: ArrowUp/Down, Enter (hanya opsi kuat / yang dinavigasi),
//   Escape, Tab (menutup tanpa memilih). ARIA combobox/listbox/option,
//   aria-expanded, aria-activedescendant disediakan Headless UI.
// - Mobile (≤640px): bottom sheet (Dialog) dengan search bar di atas.
// - allowCustom: baris "Lainnya… (Ketik Sendiri)" — memilihnya memanggil
//   onChange(CUSTOM_OPTION_VALUE, teksKetik) dan pemanggil menampilkan
//   field nama custom sendiri (wajib diisi sebelum simpan).
'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Combobox, Dialog } from '@headlessui/react';
import {
  Check,
  ChevronDown,
  Loader2,
  Plus,
  RotateCw,
  Search,
  X,
} from 'lucide-react';
import {
  CUSTOM_OPTION_VALUE,
  highlightParts,
  rankOptions,
  type RankedOption,
  type SmartOption,
} from '@/lib/perusahaan/autocomplete';
import { cn } from '@/lib/utils';

export { CUSTOM_OPTION_VALUE };
export type { SmartOption };

export interface SmartAutocompleteProps {
  options: SmartOption[];
  /** Nilai terpilih (option.value, '' = belum ada). */
  value: string;
  onChange: (value: string, customPrefill?: string) => void;
  /** Teks custom yang ditampilkan bila value === CUSTOM_OPTION_VALUE. */
  customValue?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  allowCustom?: boolean;
  customLabel?: string;
  disabled?: boolean;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  id?: string;
  'aria-label'?: string;
  maxResults?: number;
  autoFocus?: boolean;
}

function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)');
    const update = () => setMobile(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return mobile;
}

function HighlightedLabel({ label, query }: { label: string; query: string }) {
  const parts = highlightParts(label, query);
  return (
    <span className="truncate">
      {parts.map((p, i) =>
        p.match ? (
          <mark key={i} className="bg-brand/15 text-ink rounded-[2px]">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </span>
  );
}

interface CoreProps extends SmartAutocompleteProps {
  /** 'floating' = panel dropdown desktop; 'static' = daftar di bottom sheet. */
  panel: 'floating' | 'static';
}

function AutocompleteCore(props: CoreProps) {
  const {
    options,
    value,
    onChange,
    customValue,
    placeholder,
    searchPlaceholder,
    allowCustom,
    customLabel = 'Lainnya… (Ketik Sendiri)',
    disabled,
    loading,
    error,
    onRetry,
    id,
    maxResults = 100,
    autoFocus,
    panel,
  } = props;
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const selected: SmartOption | null = useMemo(() => {
    if (value === CUSTOM_OPTION_VALUE) {
      return { id: CUSTOM_OPTION_VALUE, label: customValue?.trim() || 'Lainnya', value: CUSTOM_OPTION_VALUE };
    }
    return options.find((o) => o.value === value) ?? null;
  }, [options, value, customValue]);

  const ranked = useMemo(
    () => rankOptions(options, query, maxResults),
    [options, query, maxResults],
  );
  const hasQuery = query.trim().length > 0;
  // Opsi kuat = hasil non-fuzzy (atau semua bila query kosong). Fuzzy
  // (skor 40) dipisah — hanya bisa dipilih lewat klik eksplisit.
  const strong: RankedOption[] = hasQuery
    ? ranked.filter((r) => r.score >= 50)
    : ranked;
  const fuzzy: RankedOption[] = hasQuery ? ranked.filter((r) => r.score === 40) : [];

  function handleSelect(opt: SmartOption | null) {
    if (!opt) {
      onChange('');
      return;
    }
    onChange(opt.value);
  }

  function handleCustomClick() {
    onChange(CUSTOM_OPTION_VALUE, query.trim());
    // Tutup daftar (pilihan custom dilanjutkan di field nama custom pemanggil).
    inputRef.current?.blur();
  }

  function clear() {
    onChange('');
    setQuery('');
    inputRef.current?.focus();
  }

  const listContent = (
    <>
      {loading && (
        <div className="flex items-center gap-2 px-3 py-2.5 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Memuat data…
        </div>
      )}
      {error && !loading && (
        <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2 text-[12px] text-amber-700 dark:text-amber-300">
          <span className="truncate">{error}</span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex shrink-0 items-center gap-1 font-semibold text-brand hover:underline"
            >
              <RotateCw className="h-3 w-3" /> Coba lagi
            </button>
          )}
        </div>
      )}
      {!loading && strong.length === 0 && fuzzy.length === 0 && (
        <p className="px-3 py-2.5 text-sm text-muted">
          {hasQuery ? (
            <>
              Tidak ada hasil untuk “<span className="font-medium text-ink">{query.trim()}</span>”.
            </>
          ) : (
            'Tidak ada pilihan.'
          )}
        </p>
      )}
      {strong.map(({ option, matchedAlias }) => (
        <Combobox.Option
          key={option.id}
          value={option}
          disabled={option.disabled}
          className={({ focus }) =>
            cn(
              'flex cursor-pointer items-center gap-2 px-3 py-2 text-sm',
              focus ? 'bg-brand-50 dark:bg-brand-900/30 text-ink' : 'text-ink',
              option.disabled && 'opacity-40 cursor-not-allowed',
            )
          }
        >
          {({ selected: isSelected }) => (
            <>
              <span className="min-w-0 flex-1">
                <HighlightedLabel label={option.label} query={query} />
                {matchedAlias && (
                  <span className="ml-1.5 text-[11px] text-muted">alias: {matchedAlias}</span>
                )}
                {option.category && (
                  <span className="ml-1.5 text-[11px] text-muted">· {option.category}</span>
                )}
              </span>
              {isSelected && <Check className="h-4 w-4 shrink-0 text-brand" />}
            </>
          )}
        </Combobox.Option>
      ))}
      {fuzzy.length > 0 && (
        <div className="border-t border-line">
          <p className="px-3 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
            Hasil mirip — periksa dulu sebelum memilih
          </p>
          {fuzzy.map(({ option, matchedAlias }) => (
            <button
              key={option.id}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleSelect(option)}
              className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-sm text-ink hover:bg-brand-50 dark:hover:bg-brand-900/30"
            >
              <span className="min-w-0 flex-1">
                <HighlightedLabel label={option.label} query={query} />
                {matchedAlias && (
                  <span className="ml-1.5 text-[11px] text-muted">alias: {matchedAlias}</span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
      {allowCustom && (
        <div className="border-t border-line">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleCustomClick}
            className="flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-sm font-medium text-brand hover:bg-brand-50 dark:hover:bg-brand-900/30"
          >
            <Plus className="h-4 w-4 shrink-0" />
            {customLabel}
          </button>
        </div>
      )}
    </>
  );

  return (
    <Combobox
      value={selected}
      onChange={handleSelect}
      by={(a, b) => (a?.value ?? '') === (b?.value ?? '')}
      onClose={() => setQuery('')}
      disabled={disabled}
    >
      <div className="relative">
        <div className="relative">
          <Combobox.Input
            ref={inputRef}
            id={id}
            aria-label={props['aria-label'] ?? placeholder}
            className="input pr-16"
            displayValue={(opt: SmartOption | null) => opt?.label ?? ''}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={searchPlaceholder ?? placeholder ?? 'Ketik untuk mencari…'}
            disabled={disabled}
            autoFocus={autoFocus}
          />
          <span className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin text-muted" />
            ) : (
              <>
                {selected && !disabled && (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label="Bersihkan pilihan"
                    onClick={clear}
                    className="rounded-full p-1 text-muted transition-colors hover:bg-slate-100 hover:text-ink dark:hover:bg-slate-800"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
                <Combobox.Button
                  type="button"
                  aria-label="Tampilkan pilihan"
                  className="rounded-full p-1 text-muted transition-colors hover:bg-slate-100 hover:text-ink dark:hover:bg-slate-800"
                >
                  <ChevronDown className="h-4 w-4" />
                </Combobox.Button>
              </>
            )}
          </span>
        </div>

        {panel === 'floating' ? (
          <Combobox.Options
            anchor="bottom start"
            className="z-50 mt-1 max-h-72 w-[var(--input-width)] overflow-auto rounded-card border border-line bg-white py-1 shadow-soft dark:bg-slate-900 [--anchor-gap:4px] empty:hidden focus:outline-none"
          >
            {listContent}
          </Combobox.Options>
        ) : (
          <Combobox.Options
            static
            className="mt-2 max-h-[55vh] overflow-auto rounded-card border border-line bg-white py-1 dark:bg-slate-900 focus:outline-none"
          >
            {listContent}
          </Combobox.Options>
        )}
      </div>
    </Combobox>
  );
}

export function SmartAutocomplete(props: SmartAutocompleteProps) {
  const isMobile = useIsMobile();
  const [sheetOpen, setSheetOpen] = useState(false);
  const { options, value, customValue, placeholder, disabled } = props;

  const selectedLabel = useMemo(() => {
    if (value === CUSTOM_OPTION_VALUE) return customValue?.trim() || 'Lainnya';
    return options.find((o) => o.value === value)?.label ?? '';
  }, [options, value, customValue]);

  if (isMobile) {
    return (
      <>
        <button
          type="button"
          onClick={() => setSheetOpen(true)}
          disabled={disabled}
          aria-label={props['aria-label'] ?? placeholder}
          className="input flex w-full items-center justify-between gap-2 text-left disabled:opacity-50"
        >
          <span className={cn('truncate', !selectedLabel && 'text-muted/70')}>
            {selectedLabel || placeholder || 'Ketik untuk mencari…'}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted" />
        </button>
        <Dialog
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          className="relative z-50 sm:hidden"
        >
          <div className="fixed inset-0 bg-black/40" aria-hidden="true" />
          <div className="fixed inset-x-0 bottom-0">
            <Dialog.Panel className="max-h-[85vh] overflow-auto rounded-t-2xl border border-line bg-white p-4 pb-6 shadow-soft dark:bg-slate-900">
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-600" />
              <Dialog.Title className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink">
                <Search className="h-4 w-4 text-muted" />
                {placeholder ?? 'Pilih'}
              </Dialog.Title>
              <AutocompleteCore
                {...props}
                panel="static"
                autoFocus
                onChange={(v, prefill) => {
                  props.onChange(v, prefill);
                  setSheetOpen(false);
                }}
              />
            </Dialog.Panel>
          </div>
        </Dialog>
      </>
    );
  }

  return <AutocompleteCore {...props} panel="floating" />;
}
