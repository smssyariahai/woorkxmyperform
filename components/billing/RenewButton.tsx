'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { RefreshCw } from 'lucide-react';

export function RenewButton({ disabled, reason }: { disabled?: boolean; reason?: string }) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function renew() {
    if (!confirm('Buat invoice perpanjangan untuk periode berikutnya?')) return;
    setBusy(true);
    try {
      const r = await fetch('/api/billing/renew', { method: 'POST' });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      // Respons route (2026-12-04): invoice perpanjangan MASTER
      // (shapeInvoice) + flag created. Bila invoice sudah ada (created
      // false), jangan klaim "dibuat" — arahkan langsung membayarnya.
      const inv = j.data.invoice;
      const total =
        typeof inv?.transferTotal === 'number'
          ? ` (total transfer Rp${inv.transferTotal.toLocaleString('id-ID')})`
          : '';
      toast.success(
        j.data.created === false
          ? `Invoice perpanjangan ${inv.number} sudah ada${total}. Silakan lakukan pembayaran.`
          : `Invoice perpanjangan ${inv.number} dibuat${total}. Silakan lakukan pembayaran.`,
      );
      router.refresh();
    } catch (e: any) {
      toast.error(e.message || 'Gagal membuat invoice perpanjangan.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button onClick={renew} disabled={disabled || busy} className="btn-primary !py-2 text-[13px] disabled:opacity-50">
        <RefreshCw className="h-4 w-4" /> {busy ? 'Membuat…' : 'Perpanjang Langganan'}
      </button>
      {reason && <p className="mt-1.5 text-[12px] text-muted">{reason}</p>}
    </div>
  );
}
