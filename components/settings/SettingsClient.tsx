'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardTitle, Badge } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { Input, Field } from '@/components/ui/input';
import { Skeleton, ErrorState } from '@/components/ui/states';
import { ConfirmDialog } from '@/components/ui/modal';
import { formatDateTime, cn } from '@/lib/utils';
import { Building2, User, ShieldCheck, MonitorSmartphone } from 'lucide-react';

const TABS = [
  { key: 'general', label: 'Umum', icon: Building2 },
  { key: 'profile', label: 'Profil', icon: User },
  { key: 'security', label: 'Keamanan', icon: ShieldCheck },
];

export function SettingsClient() {
  const [tab, setTab] = useState('general');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  // form states
  const [orgName, setOrgName] = useState('');
  const [industry, setIndustry] = useState('');
  const [teamSize, setTeamSize] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [newPw2, setNewPw2] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const r = await fetch('/api/settings');
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setData(j.data);
      setOrgName(j.data.org.name);
      setIndustry(j.data.org.industry ?? '');
      setTeamSize(j.data.org.teamSize ?? '');
      setName(j.data.user.name);
      setPhone(j.data.user.phone ?? '');
    } catch (e: any) {
      setError(e.message || 'Gagal memuat pengaturan.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function save(scope: string, payload: any) {
    setBusy(true);
    try {
      const r = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope, ...payload }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Pengaturan disimpan.');
      if (scope === 'password') {
        setCurPw(''); setNewPw(''); setNewPw2('');
      }
      load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal menyimpan.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="max-w-[1000px] mx-auto space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="max-w-[1000px] mx-auto">
        <div className="card"><ErrorState message={error} onRetry={load} /></div>
      </div>
    );
  }

  const canManage = ['OWNER', 'ADMIN'].includes(data.role);

  return (
    <div className="max-w-[1000px] mx-auto space-y-5">
      <div>
        <h1 className="text-[22px] font-bold text-ink">Pengaturan</h1>
      </div>

      <div className="flex gap-1.5 border-b border-line" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              'flex items-center gap-2 px-4 py-2.5 text-[13.5px] font-medium border-b-2 -mb-px transition-colors',
              tab === t.key
                ? 'border-brand text-brand-700'
                : 'border-transparent text-muted hover:text-ink'
            )}
          >
            <t.icon className="h-4 w-4" /> {t.label}
          </button>
        ))}
      </div>

      {tab === 'general' && (
        <Card>
          <CardTitle className="mb-1">Workspace</CardTitle>
          <p className="text-[13px] text-muted mb-5">
            Paket: <Badge tone="blue">{data.org.subscription?.plan ?? 'FREE'}</Badge>
          </p>
          <div className="space-y-4 max-w-lg">
            <Field label="Nama workspace">
              <Input value={orgName} onChange={(e) => setOrgName(e.target.value)} disabled={!canManage} />
            </Field>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Industri" optional>
                <Input value={industry} onChange={(e) => setIndustry(e.target.value)} disabled={!canManage} />
              </Field>
              <Field label="Jumlah tim" optional>
                <select className="input" value={teamSize} onChange={(e) => setTeamSize(e.target.value)} disabled={!canManage}>
                  <option value="">Pilih…</option>
                  {['1-5', '6-20', '21-50', '51-200', '200+'].map((t) => (
                    <option key={t} value={t}>{t} orang</option>
                  ))}
                </select>
              </Field>
            </div>
            {canManage ? (
              <Button onClick={() => save('workspace', { name: orgName, industry, teamSize })} loading={busy}>
                Simpan Perubahan
              </Button>
            ) : (
              <p className="text-[12.5px] text-muted">Hanya Owner/Admin yang dapat mengubah workspace.</p>
            )}
          </div>
        </Card>
      )}

      {tab === 'profile' && (
        <Card>
          <CardTitle className="mb-5">Profil Saya</CardTitle>
          <div className="space-y-4 max-w-lg">
            <Field label="Nama lengkap">
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Email">
              <Input value={data.user.email} disabled />
            </Field>
            <Field label="Nomor WhatsApp" optional>
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="62812xxxxxxx" />
            </Field>
            <div>
              <Button onClick={() => save('profile', { name, phone })} loading={busy}>
                Simpan Profil
              </Button>
            </div>
          </div>
        </Card>
      )}

      {tab === 'security' && (
        <div className="space-y-4">
          <Card>
            <CardTitle className="mb-5">Ubah Password</CardTitle>
            <div className="space-y-4 max-w-lg">
              <Field label="Password saat ini">
                <Input type="password" value={curPw} onChange={(e) => setCurPw(e.target.value)} autoComplete="current-password" />
              </Field>
              <div className="grid sm:grid-cols-2 gap-4">
                <Field label="Password baru">
                  <Input type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} autoComplete="new-password" />
                </Field>
                <Field label="Konfirmasi password baru">
                  <Input type="password" value={newPw2} onChange={(e) => setNewPw2(e.target.value)} autoComplete="new-password" />
                </Field>
              </div>
              <Button
                onClick={() => {
                  if (newPw !== newPw2) {
                    toast.error('Konfirmasi password tidak sama.');
                    return;
                  }
                  save('password', { currentPassword: curPw, newPassword: newPw });
                }}
                loading={busy}
              >
                Ubah Password
              </Button>
            </div>
          </Card>

          <Card>
            <CardTitle className="mb-1">Sesi Aktif</CardTitle>
            <p className="text-[13px] text-muted mb-4">Perangkat yang pernah masuk ke akun Anda.</p>
            <div className="space-y-2.5">
              {data.sessions.length === 0 && (
                <p className="text-[13px] text-muted">Belum ada data sesi.</p>
              )}
              {data.sessions.map((s: any) => (
                <div key={s.id} className="flex items-center gap-3 rounded-xl border border-line/70 px-4 py-3">
                  <MonitorSmartphone className="h-5 w-5 text-muted shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-[13px] font-medium text-ink truncate">{s.ipAddress ?? 'IP tidak diketahui'}</p>
                    <p className="text-[11.5px] text-muted truncate">{s.userAgent ?? 'Perangkat tidak diketahui'}</p>
                  </div>
                  <span className="text-[11.5px] text-muted shrink-0">{formatDateTime(s.createdAt)}</span>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[12px] text-muted">
              Arsitektur siap 2FA — hubungi admin untuk mengaktifkan verifikasi dua langkah.
            </p>
          </Card>
        </div>
      )}

    </div>
  );
}
