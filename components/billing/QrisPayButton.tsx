'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { QrCode, ExternalLink, Loader2 } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { formatIDR } from '@/lib/modular';
import { apiJson } from '@/lib/calendar/client';

// ---------------------------------------------------------------------------
// Tombol "Bayar dengan QRIS" (SayaBayar) untuk satu invoice WOORK.
// - Mengambil GET /api/tenant/subscription/payment-methods saat mount;
//   tidak render apa-apa bila QRIS nonaktif atau pemanggil bukan OWNER.
// - Klik -> POST pay-qris -> Modal panel pembayaran: tautan halaman
//   pembayaran SayaBayar (tab baru) + tombol "Saya Sudah Bayar — Cek
//   Status" (POST check-qris). Bila lunas -> toast + onPaid()/refresh.
// - Alur transfer/bukti tidak disentuh komponen ini.
// ---------------------------------------------------------------------------

interface QrisPayButtonProps {
  invoiceId: string;
  invoiceNumber: string;
  total: number;
  /** Dipanggil setelah invoice lunas via QRIS (mis. muat ulang daftar). */
  onPaid?: () => void;
  className?: string;
}

interface QrisState {
  paymentUrl: string;
  sayaBayarInvoiceId: string;
  status: string;
}

export function QrisPayButton({
  invoiceId,
  invoiceNumber,
  total,
  onPaid,
  className,
}: QrisPayButtonProps) {
  const router = useRouter();
  const [visible, setVisible] = useState(false);
  const [starting, setStarting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [panel, setPanel] = useState<QrisState | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [lastStatus, setLastStatus] = useState('');

  useEffect(() => {
    let cancelled = false;
    apiJson<{ qrisEnabled?: boolean; isOwner?: boolean }>(
      '/api/tenant/subscription/payment-methods',
    )
      .then((j) => {
        if (!cancelled) setVisible(j?.qrisEnabled === true && j?.isOwner === true);
      })
      .catch(() => {
        if (!cancelled) setVisible(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const openPanel = useCallback((state: QrisState) => {
    setPanel(state);
    setLastStatus(state.status);
    setPanelOpen(true);
  }, []);

  async function startQris() {
    setStarting(true);
    try {
      const j = await apiJson<any>(
        `/api/tenant/subscription/invoices/${invoiceId}/pay-qris`,
        { method: 'POST' },
      );
      if (j?.paid) {
        toast.success('Invoice sudah lunas via QRIS.');
        if (onPaid) onPaid();
        else router.refresh();
        return;
      }
      if (!j?.paymentUrl) throw new Error('SayaBayar tidak mengembalikan halaman pembayaran.');
      openPanel({
        paymentUrl: j.paymentUrl,
        sayaBayarInvoiceId: j.sayaBayarInvoiceId ?? '',
        status: j.status ?? 'pending',
      });
    } catch (e: any) {
      toast.error(e.message || 'Gagal membuat pembayaran QRIS.');
    } finally {
      setStarting(false);
    }
  }

  async function checkStatus() {
    if (!panel) return;
    setChecking(true);
    try {
      const j = await apiJson<any>(
        `/api/tenant/subscription/invoices/${invoiceId}/check-qris`,
        { method: 'POST' },
      );
      if (j?.paid) {
        toast.success('Pembayaran QRIS terkonfirmasi — invoice lunas.');
        setPanelOpen(false);
        setPanel(null);
        if (onPaid) onPaid();
        else router.refresh();
        return;
      }
      const status = String(j?.status ?? 'pending');
      setLastStatus(status);
      if (j?.expired) {
        toast.error(
          'Pembayaran QRIS ini sudah kedaluwarsa/gagal. Tutup panel ini lalu buat pembayaran QRIS baru.',
        );
      } else {
        toast.message(`Status pembayaran: ${status}. Belum lunas — bila Anda sudah bayar, tunggu sebentar lalu cek lagi.`);
      }
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengecek status QRIS.');
    } finally {
      setChecking(false);
    }
  }

  if (!visible) return null;

  return (
    <>
      <button
        type="button"
        onClick={startQris}
        disabled={starting}
        className={
          className ??
          'rounded-btn bg-brand px-3.5 py-2 text-[13px] font-semibold text-white disabled:opacity-50 inline-flex items-center gap-1.5'
        }
      >
        {starting ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <QrCode className="h-4 w-4" />
        )}
        {starting ? 'Membuat pembayaran…' : 'Bayar dengan QRIS'}
      </button>

      <Modal
        open={panelOpen}
        onClose={() => setPanelOpen(false)}
        title={`Pembayaran QRIS — ${invoiceNumber}`}
      >
        {panel && (
          <div className="space-y-4 text-[13.5px]">
            <p className="text-muted">
              Total yang dibayar{' '}
              <strong className="text-ink">{formatIDR(total)}</strong>. Bayar
              dengan aplikasi e-wallet/bank apa pun lewat halaman pembayaran
              SayaBayar (kode QRIS + kode unik sudah termasuk di nominalnya).
            </p>
            <a
              href={panel.paymentUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-primary w-full !py-2.5 inline-flex items-center justify-center gap-2"
            >
              <ExternalLink className="h-4 w-4" /> Buka Halaman Pembayaran
              QRIS
            </a>
            <p className="text-[12.5px] text-muted">
              Status SayaBayar terakhir:{' '}
              <strong className="text-ink">{lastStatus || panel.status}</strong>
              {panel.sayaBayarInvoiceId
                ? ` · ID ${panel.sayaBayarInvoiceId}`
                : ''}
            </p>
            <button
              type="button"
              onClick={checkStatus}
              disabled={checking}
              className="btn-secondary w-full !py-2.5 inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {checking ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <QrCode className="h-4 w-4" />
              )}
              {checking ? 'Mengecek…' : 'Saya Sudah Bayar — Cek Status'}
            </button>
            <p className="text-[12.5px] text-muted">
              Bila Anda sudah bayar di aplikasi e-wallet/bank Anda, klik
              &ldquo;Cek Status&rdquo; — invoice otomatis menjadi Lunas dan
              langganan diaktifkan. Pembayaran via transfer bank tetap bisa
              dilaporkan seperti biasa di bawah.
            </p>
          </div>
        )}
      </Modal>
    </>
  );
}
