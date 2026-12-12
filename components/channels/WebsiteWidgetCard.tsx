'use client';

// Live chat widget website (Inbox Fase 5): konfigurasi per kantor,
// snippet embed, status situs. Setting di /api/inbox/widget-settings
// (SETTINGS_MANAGE + modul chat). Widget hanya menjawab dari origin
// allowlist: domain situs tenant + custom domain + origin tambahan.
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardTitle, Badge } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { Input, Field } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/states';
import { Globe, Copy, Check } from 'lucide-react';
import {
  defaultWidgetSettings,
  type PrechatMode,
  type WebsiteWidgetSettingsValue,
} from '@/lib/inbox/website-widget-meta';

interface WidgetStatus {
  slug: string | null;
  siteUrl: string | null;
  sitePublished: boolean;
  customDomain: string | null;
  derivedOrigins: string[];
  tenantOnly: boolean;
}

const MODE_LABEL: Record<PrechatMode, string> = {
  REQUIRED: 'Wajib',
  OPTIONAL: 'Opsional',
  OFF: 'Tidak ditampilkan',
};

export function WebsiteWidgetCard() {
  const [settings, setSettings] = useState<WebsiteWidgetSettingsValue>(defaultWidgetSettings());
  const [status, setStatus] = useState<WidgetStatus | null>(null);
  const [originsText, setOriginsText] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const r = await fetch('/api/inbox/widget-settings');
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      const d = j.data;
      setSettings({
        enabled: d.enabled === true,
        title: d.title ?? defaultWidgetSettings().title,
        greeting: d.greeting ?? '',
        color: d.color ?? '#0F2A4A',
        position: d.position === 'left' ? 'left' : 'right',
        nameMode: d.nameMode ?? 'REQUIRED',
        phoneMode: d.phoneMode ?? 'OPTIONAL',
        emailMode: d.emailMode ?? 'OPTIONAL',
        privacyText: d.privacyText ?? null,
        offlineMessage: d.offlineMessage ?? null,
        allowedOrigins: Array.isArray(d.allowedOrigins) ? d.allowedOrigins : [],
        showOnWebsiteSite: d.showOnWebsiteSite !== false,
        aiEnabled: d.aiEnabled === true,
      });
      setOriginsText((Array.isArray(d.allowedOrigins) ? d.allowedOrigins : []).join('\n'));
      setStatus({
        slug: d.slug ?? null,
        siteUrl: d.siteUrl ?? null,
        sitePublished: d.sitePublished === true,
        customDomain: d.customDomain ?? null,
        derivedOrigins: Array.isArray(d.derivedOrigins) ? d.derivedOrigins : [],
        tenantOnly: d.tenantOnly === true,
      });
    } catch (e: any) {
      setError(e.message || 'Gagal memuat pengaturan widget website.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function save() {
    setSaving(true);
    try {
      const allowedOrigins = originsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const r = await fetch('/api/inbox/widget-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...settings, allowedOrigins }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(
        settings.enabled
          ? 'Widget website aktif. Pengunjung situs kini bisa chat ke Inbox.'
          : 'Widget website dimatikan. Endpoint publik berhenti; riwayat Inbox tetap ada.',
      );
      await load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal menyimpan pengaturan widget website.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <Card><Skeleton className="h-32 w-full" /></Card>;
  if (error) return <Card><p className="text-[13px] text-muted">{error}</p></Card>;

  const snippet =
    status?.slug && typeof window !== 'undefined'
      ? `<script async src="${window.location.origin}/api/public/widget/embed.js" data-site="${status.slug}"></script>`
      : '';

  const modeSelect = (
    label: string,
    value: PrechatMode,
    onChange: (v: PrechatMode) => void,
  ) => (
    <Field label={label}>
      <select
        className="input"
        value={value}
        onChange={(e) => onChange(e.target.value as PrechatMode)}
      >
        {(Object.keys(MODE_LABEL) as PrechatMode[]).map((m) => (
          <option key={m} value={m}>
            {MODE_LABEL[m]}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle>
          <span className="inline-flex items-center gap-2">
            <Globe className="h-4 w-4" /> Live Chat Widget Website
          </span>
        </CardTitle>
        <Badge tone={settings.enabled ? 'green' : 'gray'}>
          {settings.enabled ? 'Aktif' : 'Nonaktif'}
        </Badge>
      </div>
      <p className="mt-2 text-[12.5px] text-muted">
        Pengunjung website mengisi formulir singkat lalu chat langsung ke Inbox (kanal Website).
        Widget hanya bekerja dari domain yang diizinkan
        {status?.derivedOrigins.length ? (
          <>: <span className="font-medium text-ink">{status.derivedOrigins.join(', ')}</span></>
        ) : null}
        {status?.customDomain ? <> + domain kustom {status.customDomain}</> : null}
        {' '}dan origin tambahan di bawah. Domain lain ditolak.
      </p>

      {status?.tenantOnly ? (
        <p className="mt-4 rounded-xl border border-line bg-canvas p-3 text-[12.5px] text-muted">
          Widget website hanya tersedia untuk kantor tenant.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <label className="inline-flex items-center gap-2 text-[13px] font-medium text-ink cursor-pointer">
            <input
              type="checkbox"
              className="h-4 w-4 accent-brand"
              checked={settings.enabled}
              onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })}
            />
            Aktifkan widget live chat di website
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Judul widget">
              <Input
                value={settings.title}
                maxLength={80}
                onChange={(e) => setSettings({ ...settings, title: e.target.value })}
              />
            </Field>
            <Field label="Posisi">
              <select
                className="input"
                value={settings.position}
                onChange={(e) =>
                  setSettings({ ...settings, position: e.target.value as 'right' | 'left' })
                }
              >
                <option value="right">Kanan bawah</option>
                <option value="left">Kiri bawah</option>
              </select>
            </Field>
          </div>

          <Field label="Pesan sambutan">
            <Input
              value={settings.greeting}
              maxLength={300}
              onChange={(e) => setSettings({ ...settings, greeting: e.target.value })}
            />
          </Field>

          <div className="grid gap-3 sm:grid-cols-[auto_1fr] sm:items-end">
            <Field label="Warna">
              <input
                type="color"
                className="h-10 w-16 cursor-pointer rounded-lg border border-line bg-white p-1"
                value={settings.color}
                onChange={(e) => setSettings({ ...settings, color: e.target.value.toUpperCase() })}
              />
            </Field>
            <Field label="Pesan di luar jam kerja (opsional)">
              <Input
                value={settings.offlineMessage ?? ''}
                maxLength={500}
                placeholder="Kosong = tidak ditampilkan. Jam kerja mengikuti pengaturan di atas."
                onChange={(e) =>
                  setSettings({ ...settings, offlineMessage: e.target.value || null })
                }
              />
            </Field>
          </div>

          <div>
            <p className="text-[13px] font-medium text-ink">Formulir sebelum chat (pre-chat)</p>
            <div className="mt-2 grid gap-3 sm:grid-cols-3">
              {modeSelect('Nama', settings.nameMode, (v) => setSettings({ ...settings, nameMode: v }))}
              {modeSelect('Telepon', settings.phoneMode, (v) => setSettings({ ...settings, phoneMode: v }))}
              {modeSelect('Email', settings.emailMode, (v) => setSettings({ ...settings, emailMode: v }))}
            </div>
          </div>

          <Field label="Teks persetujuan privasi (opsional)">
            <textarea
              className="input min-h-[60px]"
              value={settings.privacyText ?? ''}
              maxLength={500}
              placeholder="Kosong = teks bawaan persetujuan penggunaan data untuk layanan chat."
              onChange={(e) => setSettings({ ...settings, privacyText: e.target.value || null })}
            />
          </Field>

          <Field label="Origin tambahan yang diizinkan (satu per baris, https)">
            <textarea
              className="input min-h-[72px] font-mono text-[12.5px]"
              value={originsText}
              placeholder={'https://www.contoh.com\nhttps://toko.contoh.com'}
              onChange={(e) => setOriginsText(e.target.value)}
            />
          </Field>

          <div className="space-y-2">
            <label className="flex items-start gap-2 text-[13px] text-ink cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand"
                checked={settings.showOnWebsiteSite}
                onChange={(e) =>
                  setSettings({ ...settings, showOnWebsiteSite: e.target.checked })
                }
              />
              <span>
                Tampilkan otomatis di situs Website Builder saya
                {status?.siteUrl ? (
                  <>
                    {' '}(<span className="font-medium">{status.siteUrl}</span>
                    {status.sitePublished ? ', sudah terbit' : ', belum terbit'})
                  </>
                ) : null}
                {' '}— tanpa edit kode.
              </span>
            </label>
            <label className="flex items-start gap-2 text-[13px] text-ink cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand"
                checked={settings.aiEnabled}
                onChange={(e) => setSettings({ ...settings, aiEnabled: e.target.checked })}
              />
              <span>
                AI Woo boleh membalas chat website (mengikuti jam kerja, aturan otomasi, dan
                handover ke agen seperti kanal lain).
              </span>
            </label>
          </div>

          {snippet ? (
            <div className="rounded-xl border border-line bg-canvas p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[12.5px] font-medium text-ink">
                  Pasang di website lain (tempel sebelum &lt;/body&gt;)
                </p>
                <Button
                  variant="ghost"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(snippet);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    } catch {
                      toast.error('Gagal menyalin snippet.');
                    }
                  }}
                >
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  {copied ? 'Tersalin' : 'Salin'}
                </Button>
              </div>
              <code className="mt-2 block break-all rounded-lg bg-white p-2.5 font-mono text-[11.5px] text-ink">
                {snippet}
              </code>
              <p className="mt-2 text-[12px] text-muted">
                Domain website tujuan wajib didaftarkan di Origin tambahan di atas, kalau tidak
                widget tidak akan muncul.
              </p>
            </div>
          ) : null}

          <div className="flex justify-end">
            <Button onClick={save} loading={saving}>
              Simpan Widget Website
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
