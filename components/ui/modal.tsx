'use client';

import { cn } from '@/lib/utils';
import { X } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modal bersama WOORK (U-3 Fase 5 audit UI/UX).
 *
 * - Di HP (<sm) tampil sebagai bottom-sheet: menempel di bawah layar,
 *   sudut atas membulat, tinggi maks 92dvh, padding bawah menghormati
 *   safe-area (pola AllModulesSheet). Di desktop tetap dialog tengah.
 * - Focus-trap: Tab berputar di dalam modal; fokus awal masuk ke modal
 *   dan dikembalikan ke elemen pemicu saat modal ditutup.
 * - Esc menutup. Modal bertumpuk: hanya modal teratas yang merespons
 *   Esc/Tab (dialog terakhir di DOM).
 */
export function Modal({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // onClose sering berupa closure baru tiap render induk; simpan di ref
  // agar effect fokus tidak jalan ulang (dan mencuri fokus) tiap render.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const panel = panelRef.current;
    if (panel) {
      const first = panel.querySelector<HTMLElement>(FOCUSABLE);
      (first ?? panel).focus({ preventScroll: true });
    }

    const isTopmost = () => {
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      return dialogs.length === 0 || dialogs[dialogs.length - 1] === panelRef.current;
    };

    const fn = (e: KeyboardEvent) => {
      if (!isTopmost()) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !panelRef.current) return;
      const items = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (items.length === 0) {
        e.preventDefault();
        panelRef.current.focus({ preventScroll: true });
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === panelRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', fn);
    return () => {
      document.removeEventListener('keydown', fn);
      document.body.style.overflow = prevOverflow;
      if (previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [open]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-brand-900/45 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cn(
          'card max-h-[92dvh] w-full overflow-auto rounded-b-none rounded-t-3xl p-0 shadow-pop outline-none animate-sheet-up sm:max-h-[90dvh] sm:rounded-card',
          wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'
        )}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Gagang sheet (hanya HP) — penanda visual lembar bawah. */}
        <div className="flex justify-center pt-2.5 sm:hidden" aria-hidden="true">
          <span className="h-1.5 w-10 rounded-full bg-slate-300 dark:bg-slate-600" />
        </div>
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-white px-5 py-3 dark:bg-slate-900 sm:px-6 sm:py-4">
          <h2 id={titleId} className="min-w-0 text-[16px] font-semibold text-ink">{title}</h2>
          <button
            onClick={onClose}
            className="btn-ghost -mr-2 flex h-11 w-11 shrink-0 items-center justify-center !px-0 !py-0"
            aria-label="Tutup"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="px-5 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-6">
          {children}
        </div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Ya, lanjutkan',
  loading,
  variant = 'danger',
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  loading?: boolean;
  variant?: 'danger' | 'primary';
}) {
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <p className="text-sm text-muted whitespace-pre-line">{message}</p>
      <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button className="btn-secondary" onClick={onClose} disabled={loading}>
          Batal
        </button>
        <button className={variant === 'primary' ? 'btn-primary' : 'btn-danger'} onClick={onConfirm} disabled={loading}>
          {loading ? 'Memproses…' : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
