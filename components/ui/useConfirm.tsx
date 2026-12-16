'use client';

import { useCallback, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/ui/modal';

/**
 * Konfirmasi berbasis Promise pengganti window.confirm() bawaan browser
 * (Fase 6 audit UI/UX — ConfirmDialog admin). Tampilannya konsisten
 * dengan modal WOORK (bottom-sheet di HP, focus-trap, bahasa awam),
 * tidak seperti dialog bawaan yang berbeda-beda tiap browser.
 *
 * Pakai:
 *   const { confirm, confirmDialog } = useConfirm();
 *   if (!(await confirm({ title: 'Hapus data?', message: '...' }))) return;
 *   ... render {confirmDialog} di JSX komponen.
 */
export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  /** 'danger' (merah, bawaan) untuk tindakan merusak; 'primary' untuk persetujuan biasa. */
  variant?: 'danger' | 'primary';
}

export function useConfirm() {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((v: boolean) => void) | null>(null);

  const confirm = useCallback((o: ConfirmOptions) => {
    setOpts(o);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const settle = useCallback((v: boolean) => {
    setOpts(null);
    resolver.current?.(v);
    resolver.current = null;
  }, []);

  const confirmDialog = (
    <ConfirmDialog
      open={!!opts}
      onClose={() => settle(false)}
      onConfirm={() => settle(true)}
      title={opts?.title ?? ''}
      message={opts?.message ?? ''}
      confirmLabel={opts?.confirmLabel}
      variant={opts?.variant}
    />
  );

  return { confirm, confirmDialog };
}
