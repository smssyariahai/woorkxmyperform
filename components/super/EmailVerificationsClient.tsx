'use client';

/**
 * Antrean verifikasi email pendaftaran Jalur A (K-5 Fase 2 audit).
 * Terutama untuk keadaan SMTP belum diatur: email verifikasi tidak
 * terkirim, jadi Administrator Pusat memverifikasi manual di sini
 * (atau menolak) — pendaftaran tidak pernah gagal diam-diam dan
 * database tenant tidak dibuat sebelum verifikasi.
 */
import { useCallback, useEffect, useState } from 'react';
import { Card, Badge } from '@/components/ui/primitives';
import { MailWarning } from 'lucide-react';
import { toast } from 'sonner';

interface PendingItem {
  id: string;
  companyName: string;
  adminName: string;
  adminEmail: string;
  emailStatus: string;
  expiresAt: string;
  createdAt: string;
}

const EMAIL_STATUS_META: Record<string, { tone: 'green' | 'amber' | 'red' | 'gray'; label: string }> = {
  SENT: { tone: 'green', label: 'Email terkirim' },
  SMTP_NOT_CONFIGURED: { tone: 'red', label: 'SMTP belum diatur — email tidak terkirim' },
  SEND_FAILED: { tone: 'amber', label: 'Email gagal terkirim' },
  PENDING: { tone: 'gray', label: 'Menunggu pengiriman' },
};

export function EmailVerificationsClient() {
  const [items, setItems] = useState<PendingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/super/email-verifications');
      const j = await res.json().catch(() => null);
      if (res.ok && j?.success) setItems(j.data.items ?? []);
    } catch {
      /* antrean kosong ditampilkan apa adanya */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(id: string, action: 'approve' | 'reject') {
    setBusyId(id);
    try {
      const res = await fetch(`/api/super/email-verifications/${id}/${action}`, {
        method: 'POST',
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.success) throw new Error(j?.message || 'Gagal memproses.');
      toast.success(
        action === 'approve'
          ? 'Pendaftaran terverifikasi — kantor sedang dibuat.'
          : 'Pendaftaran ditolak dan dihapus.',
      );
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Gagal memproses.');
    } finally {
      setBusyId(null);
    }
  }

  if (!loading && items.length === 0) return null;

  return (
    <Card className="p-5">
      <div className="flex items-center gap-2">
        <MailWarning className="h-5 w-5 text-amber-600" />
        <h2 className="text-[16px] font-bold text-ink">
          Menunggu Verifikasi Email ({items.length})
        </h2>
      </div>
      <p className="mt-1 text-[13px] leading-relaxed text-slate-500">
        Pendaftaran form sederhana yang belum memverifikasi email. Kantor
        mereka belum dibuat. Bila statusnya “SMTP belum diatur”, atur SMTP
        di Pengaturan Sistem agar tautan terkirim otomatis, atau verifikasi
        manual di sini sesudah memastikan pendaftarnya sah.
      </p>
      <div className="mt-4 space-y-3">
        {loading ? (
          <p className="text-[13px] text-slate-500">Memuat…</p>
        ) : (
          items.map((item) => {
            const meta = EMAIL_STATUS_META[item.emailStatus] ?? EMAIL_STATUS_META.PENDING;
            return (
              <div
                key={item.id}
                className="flex flex-wrap items-center gap-3 rounded-input border border-slate-200 px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold text-ink">
                    {item.companyName}
                  </p>
                  <p className="truncate text-[13px] text-slate-500">
                    {item.adminName} · {item.adminEmail} · daftar{' '}
                    {new Date(item.createdAt).toLocaleString('id-ID')}
                  </p>
                </div>
                <Badge tone={meta.tone}>{meta.label}</Badge>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => act(item.id, 'approve')}
                    className="min-h-11 rounded-input bg-brand-600 px-4 text-[13px] font-semibold text-white disabled:opacity-50"
                  >
                    Verifikasi manual
                  </button>
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => act(item.id, 'reject')}
                    className="min-h-11 rounded-input border border-slate-300 px-4 text-[13px] font-semibold text-slate-600 disabled:opacity-50"
                  >
                    Tolak
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </Card>
  );
}
