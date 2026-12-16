'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreVertical } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ActionMenuItem =
  | {
      label: string;
      icon?: LucideIcon;
      onClick: () => void;
      danger?: boolean;
      disabled?: boolean;
      hidden?: boolean;
    }
  | { divider: true };

export interface ActionMenuProps {
  items: ActionMenuItem[];
  /** Label aksesibilitas tombol pemicu. Default: "Menu aksi". */
  label?: string;
  /** Sisi menu relatif terhadap tombol. Default: kanan. */
  align?: 'right' | 'left';
  /** Menonaktifkan tombol pemicu. */
  disabled?: boolean;
  className?: string;
  /** Ukuran ikon titik tiga. Default: 16. */
  iconSize?: number;
}

const MENU_WIDTH = 192;
const ITEM_HEIGHT = 44; // U-2: target sentuh item menu >=44px

function isDivider(item: ActionMenuItem): item is { divider: true } {
  return 'divider' in item && item.divider === true;
}

/**
 * Satu tombol titik tiga (⋮) yang membuka menu dropdown berisi semua aksi
 * baris/item. Dipakai di semua tabel & daftar WOORK supaya tampilan rapi.
 *
 * - Menu dirender via portal ke body agar tidak terpotong container
 *   `overflow-x-auto` / `overflow-hidden` pada tabel.
 * - Posisi dihitung dari tombol pemicu; otomatis membuka ke atas bila
 *   ruang di bawah tidak cukup, dan dijepit agar tidak keluar layar.
 * - Tertutup saat klik di luar, tekan Esc, atau halaman di-scroll.
 * - Hanya warna tema WOORK (brand/ink/muted/line/canvas/danger).
 */
export function ActionMenu({
  items,
  label = 'Menu aksi',
  align = 'right',
  disabled = false,
  className,
  iconSize = 16,
}: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const visibleItems = items.filter((it) => !isDivider(it) && !it.hidden);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const visible = items.filter((it) => !isDivider(it) && !it.hidden);
    const dividers = items.filter((it) => isDivider(it)).length;
    const height = visible.length * ITEM_HEIGHT + dividers * 9 + 12;
    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow >= height + 8
        ? rect.bottom + 6
        : Math.max(8, rect.top - height - 6);
    let left =
      align === 'right' ? rect.right - MENU_WIDTH : rect.left;
    left = Math.max(8, Math.min(left, window.innerWidth - MENU_WIDTH - 8));
    setPos({ top, left });
  }, [open, items, align]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onScroll = () => setOpen(false);
    const onResize = () => setOpen(false);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open ]);

  const handleItemClick = (onClick: () => void) => {
    setOpen(false);
    onClick();
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          if (!disabled) setOpen((v) => !v);
        }}
        className={cn(
          'inline-flex h-11 w-11 items-center justify-center rounded-lg transition cursor-pointer',
          open
            ? 'bg-brand-50 text-brand-700'
            : 'text-muted hover:text-ink hover:bg-canvas',
          disabled && 'cursor-not-allowed opacity-50',
          className,
        )}
      >
        <MoreVertical size={iconSize} />
      </button>

      {open &&
        pos &&
        typeof document !== 'undefined' &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[90]"
              onClick={() => setOpen(false)}
              aria-hidden="true"
            />
            <div
              role="menu"
              aria-label={label}
              className="fixed z-[100] w-48 overflow-hidden rounded-xl border border-line bg-white py-1 shadow-pop"
              style={{ top: pos.top, left: pos.left, width: MENU_WIDTH }}
            >
              {items.map((item, idx) => {
                if (isDivider(item)) {
                  return (
                    <div
                      key={`div-${idx}`}
                      className="my-1 border-t border-line"
                      aria-hidden="true"
                    />
                  );
                }
                if (item.hidden) return null;
                const Icon = item.icon;
                return (
                  <button
                    key={`${item.label}-${idx}`}
                    type="button"
                    role="menuitem"
                    disabled={item.disabled}
                    aria-disabled={item.disabled}
                    onClick={() => handleItemClick(item.onClick)}
                    className={cn(
                      'flex min-h-11 w-full items-center gap-2 px-3 py-2.5 text-left text-[13px] font-medium transition',
                      item.danger
                        ? 'text-danger hover:bg-danger/10'
                        : 'text-ink hover:bg-brand-50',
                      item.disabled && 'cursor-not-allowed opacity-50',
                    )}
                  >
                    {Icon && (
                      <Icon
                        size={15}
                        className={cn('shrink-0', item.danger ? 'text-danger' : 'text-muted')}
                      />
                    )}
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
              {visibleItems.length === 0 && (
                <div className="flex min-h-11 items-center px-3 py-2.5 text-[13px] text-muted">
                  Tidak ada aksi
                </div>
              )}
            </div>
          </>,
          document.body,
        )}
    </>
  );
}
