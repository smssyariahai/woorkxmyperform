'use client';

// Jam kerja + auto-responder Inbox (Fase 2 Inbox, 2026-12-11).
// Setting per kantor di /api/inbox/settings (SETTINGS_MANAGE + modul
// chat). Aturan balasan otomatis: lib/inbox/business-hours.ts.
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardTitle, Badge } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/states';
import { Clock } from 'lucide-react';
import {
  WEEK_DAYS,
  WEEK_DAY_LABEL,
  type InboxSettingsValue,
  type WeekDay,
} from '@/lib/inbox/business-hours-meta';

const TIMEZONES = [
  { value: 'Asia/Jakarta', label: 'WIB (Asia/Jakarta)' },
  { value: 'Asia/Makassar', label: 'WITA (Asia/Makassar)' },
  { value: 'Asia/Jayapura', label: 'WIT (Asia/Jayapura)' },
];

export function BusinessHoursCard() {
  const [settings, setSettings] = useState<InboxSettingsValue | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const r = await fetch('/api/inbox/settings');
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setSettings(j.data);
    } catch (e: any) {
      setError(e.message || 'Gagal memuat jam kerja.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function patch(partial: Partial<InboxSettingsValue>) {
    setSettings((prev) => (prev ? { ...prev, ...partial } : prev));
  }

  function patchDay(day: WeekDay, partial: Partial<InboxSettingsValue['schedule'][WeekDay]>) {
    setSettings((prev) =>
      prev
        ? { ...prev, schedule: { ...prev.schedule, [day]: { ...prev.schedule[day], ...partial } } }
        : prev,
    );
  }

  async function save() {
    if (!settings || saving) return;
    setSaving(true);
    try {
      const r = await fetch('/api/inbox/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setSettings(j.data);
      toast.success('Jam kerja tersimpan.');
    } catch (e: any) {
      toast.error(e.message || 'Gagal menyimpan jam kerja.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <Card>
        <Skeleton className="h-40 w-full" />
      </Card>
    );
  }
  if (error || !settings) {
    return (
      <Card>
        <CardTitle>Jam Kerja &amp; Balasan Otomatis</CardTitle>
        <p className="mt-2 text-[13px] text-danger">{error || 'Pengaturan tidak tersedia.'}</p>
        <Button variant="secondary" size="sm" className="mt-3" onClick={load}>
          Coba lagi
        </Button>
      </Card>
    );
  }

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand-50 dark:bg-brand-900/25 text-brand">
          <Clock className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <CardTitle>Jam Kerja &amp; Balasan Otomatis</CardTitle>
            <Badge tone={settings.enabled ? 'green' : 'gray'}>
              {settings.enabled ? 'Aktif' : 'Nonaktif'}
            </Badge>
          </div>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-semibold text-ink">
          <input
            type="checkbox"
            className="h-4 w-4 rounded accent-brand"
            checked={settings.enabled}
            onChange={(e) => patch({ enabled: e.target.checked })}
          />
          Aktifkan
        </label>
      </div>

      <div className={settings.enabled ? 'mt-5 space-y-5' : 'mt-5 space-y-5 opacity-60'}>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-semibold text-ink">Zona waktu</span>
            <select
              value={settings.timezone}
              onChange={(e) => patch({ timezone: e.target.value })}
              className="input w-full"
              disabled={!settings.enabled}
            >
              {TIMEZONES.map((tz) => (
                <option key={tz.value} value={tz.value}>
                  {tz.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-semibold text-ink">
              Jeda balasan otomatis yang sama (jam)
            </span>
            <input
              type="number"
              min={1}
              max={168}
              value={Math.round(settings.cooldownMinutes / 60)}
              onChange={(e) => {
                const hours = Math.min(168, Math.max(1, Number(e.target.value) || 1));
                patch({ cooldownMinutes: hours * 60 });
              }}
              className="input w-full"
              disabled={!settings.enabled}
            />
          </label>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px] text-[13px]">
            <thead>
              <tr className="border-b border-line text-left text-muted">
                <th className="py-2 pr-3 font-semibold">Hari</th>
                <th className="py-2 pr-3 font-semibold">Buka</th>
                <th className="py-2 pr-3 font-semibold">Mulai</th>
                <th className="py-2 font-semibold">Selesai</th>
              </tr>
            </thead>
            <tbody>
              {WEEK_DAYS.map((day) => {
                const d = settings.schedule[day];
                return (
                  <tr key={day} className="border-b border-line/60 last:border-0">
                    <td className="py-2 pr-3 font-medium text-ink">{WEEK_DAY_LABEL[day]}</td>
                    <td className="py-2 pr-3">
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded accent-brand"
                        checked={d.enabled}
                        onChange={(e) => patchDay(day, { enabled: e.target.checked })}
                        disabled={!settings.enabled}
                        aria-label={`${WEEK_DAY_LABEL[day]} buka`}
                      />
                    </td>
                    <td className="py-2 pr-3">
                      <input
                        type="time"
                        value={d.start}
                        onChange={(e) => patchDay(day, { start: e.target.value })}
                        className="input !w-auto !py-1.5"
                        disabled={!settings.enabled || !d.enabled}
                        aria-label={`Jam mulai ${WEEK_DAY_LABEL[day]}`}
                      />
                    </td>
                    <td className="py-2">
                      <input
                        type="time"
                        value={d.end}
                        onChange={(e) => patchDay(day, { end: e.target.value })}
                        className="input !w-auto !py-1.5"
                        disabled={!settings.enabled || !d.enabled}
                        aria-label={`Jam selesai ${WEEK_DAY_LABEL[day]}`}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2 text-[12px] text-muted">
            Jam selesai lebih kecil dari jam mulai berarti melewati tengah malam (mis. 22.00–06.00).
          </p>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <label className="mb-1.5 flex cursor-pointer items-center gap-2 text-[13px] font-semibold text-ink">
              <input
                type="checkbox"
                className="h-4 w-4 rounded accent-brand"
                checked={settings.welcomeEnabled}
                onChange={(e) => patch({ welcomeEnabled: e.target.checked })}
                disabled={!settings.enabled}
              />
              Pesan sambutan (pesan pertama, jam kerja)
            </label>
            <textarea
              value={settings.welcomeMessage}
              onChange={(e) => patch({ welcomeMessage: e.target.value })}
              className="input w-full resize-y"
              rows={3}
              maxLength={1000}
              disabled={!settings.enabled || !settings.welcomeEnabled}
            />
          </div>
          <div>
            <label className="mb-1.5 flex cursor-pointer items-center gap-2 text-[13px] font-semibold text-ink">
              <input
                type="checkbox"
                className="h-4 w-4 rounded accent-brand"
                checked={settings.awayEnabled}
                onChange={(e) => patch({ awayEnabled: e.target.checked })}
                disabled={!settings.enabled}
              />
              Pesan di luar jam kerja
            </label>
            <textarea
              value={settings.awayMessage}
              onChange={(e) => patch({ awayMessage: e.target.value })}
              className="input w-full resize-y"
              rows={3}
              maxLength={1000}
              disabled={!settings.enabled || !settings.awayEnabled}
            />
          </div>
        </div>
      </div>

      <div className="mt-5 flex justify-end">
        <Button variant="primary" size="sm" onClick={save} loading={saving}>
          Simpan jam kerja
        </Button>
      </div>
    </Card>
  );
}
