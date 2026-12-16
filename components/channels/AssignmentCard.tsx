'use client';

// Assignment otomatis round-robin + tim inbox + ketersediaan agen +
// toggle AI Facebook/Instagram (Fase 3 Inbox). Setting di
// /api/inbox/assignment-settings (SETTINGS_MANAGE + modul chat).
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardTitle, Badge } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { Input, Field } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/states';
import { Modal, ConfirmDialog } from '@/components/ui/modal';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Users, Pencil, Trash2, Plus } from 'lucide-react';
import type { AssignmentSettingsValue } from '@/lib/inbox/assignment-meta';

interface Agent { id: string; name: string; role: string | null; accepting: boolean; maxActive: number | null }
interface Team { id: string; name: string; description: string | null; members: Array<{ userId: string; name: string }> }

export function AssignmentCard() {
  const [settings, setSettings] = useState<AssignmentSettingsValue | null>(null);
  const [teams, setTeams] = useState<Team[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [teamModal, setTeamModal] = useState<{ id?: string; name: string; memberUserIds: string[] } | null>(null);
  const [deleteTeam, setDeleteTeam] = useState<Team | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const r = await fetch('/api/inbox/assignment-settings');
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setSettings(j.data.settings); setTeams(j.data.teams); setAgents(j.data.agents);
    } catch (e: any) { setError(e.message || 'Gagal memuat assignment.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function save() {
    if (!settings || saving) return;
    setSaving(true);
    try {
      const r = await fetch('/api/inbox/assignment-settings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings, availability: agents.map((a) => ({ userId: a.id, accepting: a.accepting, maxActive: a.maxActive })) }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(`Assignment tersimpan. Agen tersedia saat ini: ${j.data.eligibleCount}.`);
    } catch (e: any) { toast.error(e.message || 'Gagal menyimpan.'); }
    finally { setSaving(false); }
  }

  async function saveTeam() {
    if (!teamModal) return;
    try {
      const r = await fetch(teamModal.id ? `/api/inbox/teams/${teamModal.id}` : '/api/inbox/teams', {
        method: teamModal.id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: teamModal.name, memberUserIds: teamModal.memberUserIds }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Tim inbox tersimpan.'); setTeamModal(null); load();
    } catch (e: any) { toast.error(e.message || 'Gagal menyimpan tim.'); }
  }

  if (loading) return <Card><Skeleton className="h-40 w-full" /></Card>;
  if (error || !settings) return (
    <Card><CardTitle>Assignment Otomatis &amp; Tim Inbox</CardTitle>
      <p className="mt-2 text-[13px] text-danger">{error || 'Tidak tersedia.'}</p>
      <Button variant="secondary" size="sm" className="mt-3" onClick={load}>Coba lagi</Button></Card>
  );

  const patch = (p: Partial<AssignmentSettingsValue>) => setSettings({ ...settings, ...p });

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand-50 dark:bg-brand-900/25 text-brand">
          <Users className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <CardTitle>Assignment Otomatis &amp; Tim Inbox</CardTitle>
            <Badge tone={settings.autoAssignEnabled ? 'green' : 'gray'}>{settings.autoAssignEnabled ? 'Aktif' : 'Nonaktif'}</Badge>
          </div>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-semibold text-ink">
          <input type="checkbox" className="h-4 w-4 rounded accent-brand" checked={settings.autoAssignEnabled}
            onChange={(e) => patch({ autoAssignEnabled: e.target.checked })} />
          Round-robin
        </label>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <Field label="Pool agen">
          <select className="input w-full" value={settings.autoAssignTeamId ?? ''}
            onChange={(e) => patch({ autoAssignTeamId: e.target.value || null })}>
            <option value="">Semua agen yang tersedia</option>
            {teams.map((t) => <option key={t.id} value={t.id}>Tim {t.name}</option>)}
          </select>
        </Field>
        <Field label="Bila tidak ada agen tersedia">
          <select className="input w-full" value={settings.autoAssignFallback}
            onChange={(e) => patch({ autoAssignFallback: e.target.value as 'WOO' | 'TEAM' })}>
            <option value="WOO">Tetap ditangani Woo</option>
            <option value="TEAM">Masuk antrean tim</option>
          </select>
        </Field>
        <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-semibold text-ink">
          <input type="checkbox" className="h-4 w-4 rounded accent-brand" checked={settings.aiFacebookEnabled}
            onChange={(e) => patch({ aiFacebookEnabled: e.target.checked })} />
          AI Woo membalas Facebook
        </label>
        <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-semibold text-ink">
          <input type="checkbox" className="h-4 w-4 rounded accent-brand" checked={settings.aiInstagramEnabled}
            onChange={(e) => patch({ aiInstagramEnabled: e.target.checked })} />
          AI Woo membalas Instagram
        </label>
      </div>

      <div className="mt-6 flex items-center justify-between">
        <h3 className="text-[14px] font-bold text-ink">Tim Inbox</h3>
        <Button size="sm" variant="secondary" onClick={() => setTeamModal({ name: '', memberUserIds: [] })}>
          <Plus className="h-4 w-4" /> Tambah Tim
        </Button>
      </div>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-[13px] table-cards">
          <thead><tr className="border-b border-line text-left text-muted">
            <th className="py-2 pr-2 w-10">No</th><th className="py-2 pr-2">Tim</th><th className="py-2 pr-2">Anggota</th><th className="py-2 w-10" />
          </tr></thead>
          <tbody>
            {teams.length === 0 && <tr><td colSpan={4} className="py-3 text-muted">Belum ada tim inbox.</td></tr>}
            {teams.map((t, i) => (
              <tr key={t.id} className="border-b border-line/60">
                <td data-label="No" className="py-2 pr-2 text-muted">{i + 1}</td>
                <td data-label="Tim" className="py-2 pr-2 font-semibold text-ink">{t.name}</td>
                <td data-label="Anggota" className="py-2 pr-2 text-muted">{t.members.map((m) => m.name).join(', ') || '—'}</td>
                <td data-label="Aksi" className="py-2">
                  <ActionMenu label={`Menu tim ${t.name}`} items={[
                    { label: 'Ubah', icon: Pencil, onClick: () => setTeamModal({ id: t.id, name: t.name, memberUserIds: t.members.map((m) => m.userId) }) },
                    { label: 'Hapus tim inbox', icon: Trash2, danger: true, onClick: () => setDeleteTeam(t) },
                  ]} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="mt-6 text-[14px] font-bold text-ink">Ketersediaan Agen</h3>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-[13px] table-cards">
          <thead><tr className="border-b border-line text-left text-muted">
            <th className="py-2 pr-2 w-10">No</th><th className="py-2 pr-2">Agen</th>
            <th className="py-2 pr-2">Menerima assignment</th><th className="py-2">Kapasitas maks. aktif</th>
          </tr></thead>
          <tbody>
            {agents.map((a, i) => (
              <tr key={a.id} className="border-b border-line/60">
                <td data-label="No" className="py-2 pr-2 text-muted">{i + 1}</td>
                <td data-label="Agen" className="py-2 pr-2 font-semibold text-ink">{a.name}{a.role ? <span className="font-normal text-muted"> ({a.role})</span> : null}</td>
                <td data-label="Menerima assignment" className="py-2 pr-2">
                  <input type="checkbox" className="h-4 w-4 rounded accent-brand" checked={a.accepting}
                    onChange={(e) => setAgents(agents.map((x) => x.id === a.id ? { ...x, accepting: e.target.checked } : x))} />
                </td>
                <td data-label="Kapasitas maks. aktif" className="py-2">
                  <input type="number" min={1} max={500} placeholder="Tanpa batas" className="input !w-32 !py-1.5"
                    value={a.maxActive ?? ''}
                    onChange={(e) => setAgents(agents.map((x) => x.id === a.id ? { ...x, maxActive: e.target.value ? Number(e.target.value) : null } : x))} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-5 flex justify-end">
        <Button onClick={save} loading={saving}>Simpan Assignment</Button>
      </div>

      <Modal open={!!teamModal} onClose={() => setTeamModal(null)} title={teamModal?.id ? 'Ubah Tim Inbox' : 'Tambah Tim Inbox'}>
        {teamModal && (
          <div className="space-y-4">
            <Field label="Nama tim">
              <Input value={teamModal.name} onChange={(e) => setTeamModal({ ...teamModal, name: e.target.value })} placeholder="Contoh: CS" />
            </Field>
            <div>
              <p className="mb-2 text-[13px] font-semibold text-ink">Anggota</p>
              <div className="max-h-56 space-y-1 overflow-y-auto">
                {agents.map((a) => (
                  <label key={a.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] text-ink hover:bg-canvas">
                    <input type="checkbox" className="h-4 w-4 rounded accent-brand"
                      checked={teamModal.memberUserIds.includes(a.id)}
                      onChange={(e) => setTeamModal({ ...teamModal, memberUserIds: e.target.checked ? [...teamModal.memberUserIds, a.id] : teamModal.memberUserIds.filter((id) => id !== a.id) })} />
                    {a.name}
                  </label>
                ))}
              </div>
              <p className="mt-2 text-[12px] text-muted">Satu anggota hanya di satu departemen — memasukkan anggota memindahkannya dari departemen sebelumnya.</p>
            </div>
            <div className="flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setTeamModal(null)}>Batal</button>
              <Button onClick={saveTeam} disabled={!teamModal.name.trim()}>Simpan Tim</Button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog open={!!deleteTeam} onClose={() => setDeleteTeam(null)}
        title="Hapus tim inbox?"
        message={`Tim ${deleteTeam?.name ?? ''} tidak lagi jadi tujuan assignment. Departemen dan anggotanya tetap ada.`}
        confirmLabel="Hapus"
        onConfirm={async () => {
          if (!deleteTeam) return;
          const r = await fetch(`/api/inbox/teams/${deleteTeam.id}`, { method: 'DELETE' });
          const j = await r.json();
          if (!j.success) toast.error(j.message); else { toast.success('Tim inbox dihapus.'); load(); }
          setDeleteTeam(null);
        }} />
    </Card>
  );
}
