'use client';

// Survei CSAT WhatsApp (Fase 4): opt-in per kantor, default mati.
// Setting di /api/inbox/settings yang sama dengan jam kerja.
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardTitle, Badge } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { Input, Field } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/states';
import { Star } from 'lucide-react';
import { defaultCsatSettings, type CsatSettingsValue } from '@/lib/inbox/csat-meta';

export function CsatCard() {
  const [settings, setSettings] = useState<CsatSettingsValue>(defaultCsatSettings());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const r = await fetch('/api/inbox/settings');
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setSettings({
        csatEnabled: j.data.csatEnabled === true,
        csatQuestion: j.data.csatQuestion ?? defaultCsatSettings().csatQuestion,
        csatCooldownDays: j.data.csatCooldownDays ?? 7,
        csatWindowHours: j.data.csatWindowHours ?? 72,
      });
    } catch (e: any) {
      setError(e.message || 'Gagal memuat pengaturan CSAT.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function save() {
    setSaving(true);
    try {
      const r = await fetch('/api/inbox/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Pengaturan CSAT tersimpan.');
    } catch (e: any) {
      toast.error(e.message || 'Gagal menyimpan pengaturan CSAT.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <Card><Skeleton className="h-32 w-full" /></Card>;
  if (error) return <Card><p className="text-[13px] text-muted">{error}</p></Card>;

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle>
          <span className="inline-flex items-center gap-2">
            <Star className="h-4 w-4" /> Survei Kepuasan (CSAT) WhatsApp
          </span>
        </CardTitle>
        <Badge tone={settings.csatEnabled ? 'green' : 'gray'}>
          {settings.csatEnabled ? 'Aktif' : 'Nonaktif'}
        </Badge>
      </div>
      <p className="mt-2 text-[12.5px] text-muted">
        Bila aktif, pelanggan WhatsApp menerima pertanyaan rating 1–5 setelah percakapannya
        ditandai Selesai. Cooldown per pelanggan mencegah survei beruntun; pelanggan opt-out
        tidak dikirimi. Hasilnya tampil di Laporan Inbox.
      </p>
      <div className="mt-4 space-y-4">
        <label className="inline-flex items-center gap-2 text-[13px] font-medium text-ink cursor-pointer">
          <input
            type="checkbox"
            className="h-4 w-4 accent-brand"
            checked={settings.csatEnabled}
            onChange={(e) => setSettings({ ...settings, csatEnabled: e.target.checked })}
          />
          Aktifkan survei CSAT setelah percakapan selesai
        </label>
        <Field label="Pertanyaan survei">
          <textarea
            className="input min-h-[72px]"
            value={settings.csatQuestion}
            maxLength={1000}
            onChange={(e) => setSettings({ ...settings, csatQuestion: e.target.value })}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Cooldown per pelanggan (hari)">
            <Input
              type="number" min="1" max="90" value={settings.csatCooldownDays}
              onChange={(e) => setSettings({ ...settings, csatCooldownDays: Number(e.target.value) })}
            />
          </Field>
          <Field label="Jendela jawab rating (jam)">
            <Input
              type="number" min="1" max="720" value={settings.csatWindowHours}
              onChange={(e) => setSettings({ ...settings, csatWindowHours: Number(e.target.value) })}
            />
          </Field>
        </div>
        <div className="flex justify-end">
          <Button onClick={save} loading={saving}>Simpan CSAT</Button>
        </div>
      </div>
    </Card>
  );
}
