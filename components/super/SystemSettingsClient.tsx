'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardTitle, Badge } from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/useConfirm';
import { Input, Field, PasswordInput } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  ShieldCheck,
  KeyRound,
  Save,
  Loader2,
  Timer,
  Mail,
  Send,
  QrCode,
  LayoutTemplate,
  Eye,
  Check,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  LANDING_TEMPLATES,
  type LandingTemplateKey,
} from '@/lib/marketing/landing-templates';

const EMPTY = {
  google_client_id: '',
  google_client_secret: '',
  turnstile_site_key: '',
  turnstile_secret_key: '',
  'smtp.host': '',
  'smtp.port': '587',
  'smtp.user': '',
  'smtp.pass': '',
  'smtp.from': '',
};

export function SystemSettingsClient() {
  const { confirm, confirmDialog } = useConfirm();
  const [values, setValues] = useState({ ...EMPTY });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [trialEnabled, setTrialEnabled] = useState(true);
  const [trialSaving, setTrialSaving] = useState(false);
  const [testSending, setTestSending] = useState(false);
  // K-3: status Turnstile efektif dari server (DB/env) untuk banner.
  const [turnstileConfigured, setTurnstileConfigured] = useState<boolean | null>(null);
  // Pembayaran QRIS via SayaBayar (2026-12-04). API key TIDAK PERNAH
  // dikembalikan server — hanya flag sudah-terisi; input kosong = key
  // tidak diubah saat simpan.
  const [qrisEnabled, setQrisEnabled] = useState(false);
  const [qrisSaving, setQrisSaving] = useState(false);
  const [sayaBayarKey, setSayaBayarKey] = useState('');
  const [sayaBayarKeyConfigured, setSayaBayarKeyConfigured] = useState(false);
  const [keySaving, setKeySaving] = useState(false);
  const [activeLandingTemplate, setActiveLandingTemplate] =
    useState<LandingTemplateKey | null>(null);
  const [landingTemplateSaving, setLandingTemplateSaving] =
    useState<LandingTemplateKey | null>(null);

  useEffect(() => {
    fetch('/api/super/system-settings')
      .then((r) => r.json())
      .then((j) => {
        if (j.success) {
          setValues({ ...EMPTY, ...j.data });
          setTurnstileConfigured(j.data.turnstileConfigured ?? null);
        }
        else toast.error(j.message || 'Gagal memuat pengaturan.');
      })
      .catch(() => toast.error('Gagal memuat pengaturan.'))
      .finally(() => setLoading(false));
    fetch('/api/public/pricing')
      .then((r) => r.json())
      .then((j) => {
        if (j.success && j.data?.settings) {
          setTrialEnabled(j.data.settings.trialEnabled ?? true);
          setQrisEnabled(j.data.settings.qrisEnabled ?? false);
          setSayaBayarKeyConfigured(j.data.settings.sayaBayarKeyConfigured ?? false);
        }
      })
      .catch(() => {});
    fetch('/api/super/landing-template')
      .then((r) => r.json())
      .then((j) => {
        if (j.success && j.data?.activeTemplate) {
          setActiveLandingTemplate(j.data.activeTemplate);
        } else {
          toast.error(j.message || 'Gagal memuat template landing page.');
        }
      })
      .catch(() => toast.error('Gagal memuat template landing page.'));
  }, []);

  async function activateLandingTemplate(template: (typeof LANDING_TEMPLATES)[number]) {
    if (activeLandingTemplate === template.key) return;
    if (
      !(await confirm({
        title: 'Aktifkan template landing page?',
        message: `Template "${template.name}" akan menjadi landing page woork.id. Pengunjung akan langsung melihat tampilan baru ini.`,
        confirmLabel: 'Ya, aktifkan',
        variant: 'primary',
      }))
    ) {
      return;
    }
    setLandingTemplateSaving(template.key);
    try {
      const r = await fetch('/api/super/landing-template', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ template: template.key }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setActiveLandingTemplate(j.data?.activeTemplate ?? template.key);
      toast.success(`Template landing page "${template.name}" diaktifkan.`);
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengubah template landing page.');
    } finally {
      setLandingTemplateSaving(null);
    }
  }

  async function saveTrial(next: boolean) {
    const prev = trialEnabled;
    setTrialEnabled(next);
    setTrialSaving(true);
    try {
      const r = await fetch('/api/super/pricing/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ trialEnabled: next }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(next ? 'Sistem trial diaktifkan.' : 'Sistem trial dinonaktifkan.');
    } catch (e: any) {
      setTrialEnabled(prev);
      toast.error(e.message || 'Gagal mengubah sistem trial.');
    } finally {
      setTrialSaving(false);
    }
  }

  async function saveQris(next: boolean) {
    const prev = qrisEnabled;
    setQrisEnabled(next);
    setQrisSaving(true);
    try {
      const r = await fetch('/api/super/pricing/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ qrisEnabled: next }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(next ? 'Pembayaran QRIS diaktifkan.' : 'Pembayaran QRIS dinonaktifkan.');
    } catch (e: any) {
      setQrisEnabled(prev);
      toast.error(e.message || 'Gagal mengubah pembayaran QRIS.');
    } finally {
      setQrisSaving(false);
    }
  }

  async function saveSayaBayarKey() {
    if (!sayaBayarKey.trim()) {
      toast.error('Isi API key SayaBayar dulu (atau pakai tombol Hapus untuk menghapus key tersimpan).');
      return;
    }
    setKeySaving(true);
    try {
      const r = await fetch('/api/super/pricing/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sayaBayarApiKey: sayaBayarKey.trim() }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setSayaBayarKey('');
      setSayaBayarKeyConfigured(true);
      toast.success('API key SayaBayar disimpan.');
    } catch (e: any) {
      toast.error(e.message || 'Gagal menyimpan API key.');
    } finally {
      setKeySaving(false);
    }
  }

  async function clearSayaBayarKey() {
    if (!(await confirm({ title: 'Hapus API key SayaBayar?', message: 'API key yang tersimpan akan dihapus. Pembayaran QRIS akan nonaktif sampai key baru diisi.', confirmLabel: 'Ya, hapus key' }))) return;
    setKeySaving(true);
    try {
      const r = await fetch('/api/super/pricing/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sayaBayarApiKey: '' }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setSayaBayarKey('');
      setSayaBayarKeyConfigured(false);
      toast.success('API key SayaBayar dihapus.');
    } catch (e: any) {
      toast.error(e.message || 'Gagal menghapus API key.');
    } finally {
      setKeySaving(false);
    }
  }

  function set(k: keyof typeof EMPTY, v: string) {
    setValues((p) => ({ ...p, [k]: v }));
  }

  async function save() {
    setSaving(true);
    try {
      const r = await fetch('/api/super/system-settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(values),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Pengaturan sistem disimpan.');
    } catch (e: any) {
      toast.error(e.message || 'Gagal menyimpan pengaturan.');
    } finally {
      setSaving(false);
    }
  }

  async function sendTestEmail() {
    setTestSending(true);
    try {
      const r = await fetch('/api/super/system-settings/test-email', { method: 'POST' });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(`Email uji terkirim ke ${j.data?.to ?? 'email Anda'}. Cek kotak masuk (dan folder spam).`);
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengirim email uji.');
    } finally {
      setTestSending(false);
    }
  }

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center text-muted">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  return (
    <div className="max-w-[900px] mx-auto space-y-6">
      {confirmDialog}
      <div>
        <h1 className="text-[22px] font-bold text-ink flex items-center gap-2">
          <ShieldCheck className="h-6 w-6 text-brand" /> Pengaturan Sistem
        </h1>
      </div>

      <Card>
        <CardTitle className="flex items-center gap-2">
          <LayoutTemplate className="h-5 w-5 text-brand" /> Template Landing Page
        </CardTitle>
        <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
          Pilih tampilan halaman utama woork.id. Perubahan langsung berlaku untuk
          pengunjung setelah diaktifkan. Pratinjau membuka template terpilih di tab
          baru tanpa mengubah template aktif.
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {LANDING_TEMPLATES.map((template) => {
            const isActive = activeLandingTemplate === template.key;
            const isSaving = landingTemplateSaving === template.key;
            return (
              <div
                key={template.key}
                className={cn(
                  'flex flex-col rounded-card border p-4 transition-colors',
                  isActive
                    ? 'border-brand bg-brand-50/60 dark:bg-brand-900/10'
                    : 'border-line bg-white dark:bg-slate-900'
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <p className="text-[15px] font-bold text-ink">{template.name}</p>
                  {isActive && <Badge tone="green">Aktif</Badge>}
                </div>
                <p className="mt-2 flex-1 text-[13px] leading-relaxed text-muted">
                  {template.description}
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    loading={isSaving}
                    disabled={isActive || landingTemplateSaving !== null}
                    onClick={() => activateLandingTemplate(template)}
                    className="!px-4 !py-2"
                  >
                    {isActive ? (
                      <>
                        <Check className="h-4 w-4" /> Sedang Aktif
                      </>
                    ) : (
                      'Aktifkan'
                    )}
                  </Button>
                  <a
                    href={`/?previewTemplate=${template.key}`}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-secondary inline-flex min-h-[36px] items-center gap-1.5 px-4 py-2 text-[13px]"
                  >
                    <Eye className="h-4 w-4" /> Pratinjau
                  </a>
                </div>
              </div>
            );
          })}
        </div>
        {activeLandingTemplate === null && (
          <p className="mt-3 flex items-center gap-2 text-[12.5px] text-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Memuat template aktif…
          </p>
        )}
      </Card>

      <Card>
        <CardTitle>Google OAuth Client ID (Untuk Login/Daftar via Gmail)</CardTitle>
        <div className="mt-4 space-y-4">
          <Field label="Google OAuth Client ID">
            <Input
              value={values.google_client_id}
              onChange={(e) => set('google_client_id', e.target.value)}
              placeholder="xxxx.apps.googleusercontent.com"
              autoComplete="off"
              spellCheck={false}
            />
            <p className="mt-1.5 text-[12.5px] text-muted">
              Biarkan kosong jika tidak ingin menampilkan tombol Login Google
            </p>
          </Field>
          <Field label="Google OAuth Client Secret">
            <PasswordInput
              value={values.google_client_secret}
              onChange={(e) => set('google_client_secret', e.target.value)}
              placeholder="GOCSPX-••••••••••••••••"
              autoComplete="new-password"
              spellCheck={false}
            />
            <p className="mt-1.5 text-[12.5px] text-muted">
              Wajib diisi bersama Client ID agar login Google berfungsi
            </p>
          </Field>
        </div>
      </Card>

      <Card>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-brand" /> Cloudflare Turnstile (Untuk keamanan Login/Register)
        </CardTitle>
        <div className="mt-4 space-y-4">
          {turnstileConfigured === false && (
            <div className="rounded-input border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] font-medium text-amber-800" role="alert">
              Turnstile BELUM AKTIF: Site Key + Secret Key belum terisi, jadi login, daftar,
              lupa password, dan reset password berjalan tanpa verifikasi CAPTCHA
              (rate-limit server tetap aktif). Isi kedua kunci dari dashboard Cloudflare
              untuk mengaktifkannya.
            </div>
          )}
          <Field label="Cloudflare Turnstile Site Key">
            <Input
              value={values.turnstile_site_key}
              onChange={(e) => set('turnstile_site_key', e.target.value)}
              placeholder="0x4AAAAAAA••••••••••••"
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
          <Field label="Cloudflare Turnstile Secret Key">
            <Input
              value={values.turnstile_secret_key}
              onChange={(e) => set('turnstile_secret_key', e.target.value)}
              placeholder="Belum diisi — tempel Secret Key dari dashboard Cloudflare"
              autoComplete="off"
              spellCheck={false}
            />
            <p className="mt-1.5 text-[12.5px] text-muted">
              Kosong = Turnstile nonaktif (tidak disarankan untuk server produksi).
            </p>
          </Field>
          <p className="text-[12.5px] text-muted">
            Bila aktif, verifikasi Turnstile diterapkan pada halaman Login, Daftar, Lupa Password,
            dan Reset Password.
          </p>
        </div>
      </Card>

      <Card>
        <CardTitle className="flex items-center gap-2">
          <Mail className="h-5 w-5 text-brand" /> Email SMTP (Pengiriman Invoice &amp; Pengumuman)
        </CardTitle>
        <div className="mt-4 space-y-4">
          <p className="text-[12.5px] text-muted">
            Dipakai untuk mengirim email invoice ke tenant saat tagihan terbit, dan email
            pengumuman. Bila dikosongkan, email tidak dikirim (invoice tetap muncul di
            aplikasi). Untuk Gmail, pakai App Password — bukan password akun biasa.
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_120px]">
            <Field label="SMTP Host">
              <Input
                value={values['smtp.host']}
                onChange={(e) => set('smtp.host', e.target.value)}
                placeholder="smtp.gmail.com"
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
            <Field label="SMTP Port">
              <Input
                value={values['smtp.port']}
                onChange={(e) => set('smtp.port', e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="587"
                autoComplete="off"
                inputMode="numeric"
              />
            </Field>
          </div>
          <Field label="SMTP User (email pengirim)">
            <Input
              value={values['smtp.user']}
              onChange={(e) => set('smtp.user', e.target.value)}
              placeholder="admin@woork.id"
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
          <Field label="SMTP Password / App Password">
            <PasswordInput
              value={values['smtp.pass']}
              onChange={(e) => set('smtp.pass', e.target.value)}
              placeholder="••••••••••••••••"
              autoComplete="new-password"
              spellCheck={false}
            />
          </Field>
          <Field label="Alamat pengirim (From) — opsional">
            <Input
              value={values['smtp.from']}
              onChange={(e) => set('smtp.from', e.target.value)}
              placeholder="WOORK <admin@woork.id>"
              autoComplete="off"
              spellCheck={false}
            />
            <p className="mt-1.5 text-[12.5px] text-muted">
              Bila kosong, dipakai SMTP User sebagai pengirim.
            </p>
          </Field>
          <div className="flex items-center gap-3">
            <Button onClick={sendTestEmail} loading={testSending} className="!py-2 !px-4">
              <Send className="h-4 w-4" /> Kirim email uji
            </Button>
            <p className="text-[12.5px] text-muted">
              Email uji dikirim ke alamat email akun admin Anda. Simpan dulu bila baru mengubah pengaturan.
            </p>
          </div>
        </div>
      </Card>

      <Card>
        <CardTitle className="flex items-center gap-2">
          <QrCode className="h-5 w-5 text-brand" /> Pembayaran QRIS (SayaBayar)
        </CardTitle>
        <div className="mt-4 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="text-[13.5px] leading-relaxed">
              <p className="font-semibold text-ink">{qrisEnabled ? 'QRIS aktif' : 'QRIS nonaktif'}</p>
              <p className="mt-1 text-muted">
                Bila aktif dan API key terisi, tenant melihat tombol &ldquo;Bayar dengan
                QRIS&rdquo; di invoice yang belum dibayar (/langganan dan /upgrade).
                Pembayaran lunas otomatis tanpa menunggu Master. Nominal yang dikirim
                ke SayaBayar adalah total invoice WOORK apa adanya; SayaBayar
                menambahkan kode unik 1–999 di sisinya.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={qrisEnabled}
              aria-label="Pembayaran QRIS"
              disabled={qrisSaving}
              onClick={() => saveQris(!qrisEnabled)}
              className={cn(
                'relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50',
                qrisEnabled ? 'bg-brand' : 'bg-line'
              )}
            >
              <span
                className={cn(
                  'absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all',
                  qrisEnabled ? 'left-[22px]' : 'left-0.5'
                )}
              />
            </button>
          </div>
          <Field label="API Key SayaBayar">
            <PasswordInput
              value={sayaBayarKey}
              onChange={(e) => setSayaBayarKey(e.target.value)}
              placeholder={sayaBayarKeyConfigured ? '•••••••••••••••• (sudah tersimpan — isi untuk mengganti)' : 'Tempel API key dari dashboard SayaBayar'}
              autoComplete="new-password"
              spellCheck={false}
            />
            <p className="mt-1.5 text-[12.5px] text-muted">
              Key hanya tersimpan di server dan tidak pernah ditampilkan kembali.
              {sayaBayarKeyConfigured ? ' Key sudah tersimpan.' : ' Belum ada key tersimpan.'}
            </p>
          </Field>
          <div className="flex items-center gap-3">
            <Button onClick={saveSayaBayarKey} loading={keySaving} className="!py-2 !px-4">
              <Save className="h-4 w-4" /> Simpan API Key
            </Button>
            {sayaBayarKeyConfigured && (
              <button
                type="button"
                onClick={clearSayaBayarKey}
                disabled={keySaving}
                className="text-[13px] font-medium text-danger hover:underline disabled:opacity-50"
              >
                Hapus key tersimpan
              </button>
            )}
          </div>
        </div>
      </Card>

      <Card>
        <CardTitle className="flex items-center gap-2">
          <Timer className="h-5 w-5 text-brand" /> Sistem Trial
        </CardTitle>
        <div className="mt-4 flex items-start justify-between gap-4">
          <div className="text-[13.5px] leading-relaxed">
            <p className="font-semibold text-ink">{trialEnabled ? 'Trial aktif' : 'Trial nonaktif'}</p>
            <p className="mt-1 text-muted">
              Bila aktif, pendaftar baru bisa memilih trial (Jalur B: 30 hari; Jalur A: 14 hari).
              Bila dimatikan, pendaftaran baru langsung berlangganan berbayar dan tenant baru
              yang dibuat Master langsung aktif — tanpa masa trial. Berlaku untuk pendaftaran
              baru setelah perubahan; tenant trial yang sudah berjalan tidak berubah.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={trialEnabled}
            aria-label="Sistem trial"
            disabled={trialSaving}
            onClick={() => saveTrial(!trialEnabled)}
            className={cn(
              'relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50',
              trialEnabled ? 'bg-brand' : 'bg-line'
            )}
          >
            <span
              className={cn(
                'absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all',
                trialEnabled ? 'left-[22px]' : 'left-0.5'
              )}
            />
          </button>
        </div>
      </Card>

      <div className="flex justify-end">
        <Button onClick={save} loading={saving} className="!py-2.5 !px-6">
          <Save className="h-4 w-4" /> Simpan Pengaturan
        </Button>
      </div>
    </div>
  );
}
