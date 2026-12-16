'use client';

// Aturan otomasi inbox (Fase 3 Inbox): daftar bernomor + tambah/ubah/
// hapus/toggle + log eksekusi. API /api/inbox/automation-rules.
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardTitle, Badge } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { Input, Field } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/states';
import { Modal, ConfirmDialog } from '@/components/ui/modal';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Zap, Pencil, Trash2, Plus, Power } from 'lucide-react';
import { TRIGGER_LABEL, describeAction, type AutomationAction } from '@/lib/inbox/automation-meta';

interface Rule {
  id: string; name: string; isActive: boolean; priority: number;
  triggerType: string; triggerValue: string;
  conditionChannel: string | null; conditionStatus: string | null; conditionTagName: string | null;
  actions: AutomationAction[]; cooldownMinutes: number;
}
interface Log { id: string; ruleName: string | null; triggerType: string; status: string; detail: string | null; createdAt: string }

const emptyForm = (): Omit<Rule, 'id'> => ({
  name: '', isActive: true, priority: 0, triggerType: 'KEYWORD', triggerValue: '',
  conditionChannel: null, conditionStatus: null, conditionTagName: null,
  actions: [{ type: 'add_tag', tagName: '' }], cooldownMinutes: 60,
});

export function AutomationRulesCard() {
  const [rules, setRules] = useState<Rule[]>([]);
  const [logs, setLogs] = useState<Log[]>([]);
  const [agents, setAgents] = useState<Array<{ id: string; name: string }>>([]);
  const [teams, setTeams] = useState<Array<{ id: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState<(Omit<Rule, 'id'> & { id?: string }) | null>(null);
  const [deleteRule, setDeleteRule] = useState<Rule | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [r, l, a, t] = await Promise.all([
        fetch('/api/inbox/automation-rules').then((x) => x.json()),
        fetch('/api/inbox/automation-logs').then((x) => x.json()),
        fetch('/api/assignable-members?for=inbox').then((x) => x.json()).catch(() => ({})),
        fetch('/api/inbox/teams').then((x) => x.json()).catch(() => ({})),
      ]);
      if (!r.success) throw new Error(r.message);
      setRules(r.data); if (l.success) setLogs(l.data.slice(0, 20));
      if (a.success) setAgents(a.data); if (t.success) setTeams(t.data);
    } catch (e: any) { setError(e.message || 'Gagal memuat aturan.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function save() {
    if (!form) return;
    try {
      const r = await fetch(form.id ? `/api/inbox/automation-rules/${form.id}` : '/api/inbox/automation-rules', {
        method: form.id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Aturan otomasi tersimpan.'); setForm(null); load();
    } catch (e: any) { toast.error(e.message || 'Gagal menyimpan aturan.'); }
  }

  async function toggle(rule: Rule) {
    const r = await fetch(`/api/inbox/automation-rules/${rule.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: !rule.isActive }),
    });
    const j = await r.json();
    if (!j.success) toast.error(j.message); else load();
  }

  if (loading) return <Card><Skeleton className="h-40 w-full" /></Card>;
  if (error) return (
    <Card><CardTitle>Aturan Otomasi Inbox</CardTitle>
      <p className="mt-2 text-[13px] text-danger">{error}</p>
      <Button variant="secondary" size="sm" className="mt-3" onClick={load}>Coba lagi</Button></Card>
  );

  const setAction = (i: number, a: AutomationAction) =>
    form && setForm({ ...form, actions: form.actions.map((x, j) => (j === i ? a : x)) });

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand-50 dark:bg-brand-900/25 text-brand">
          <Zap className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1"><CardTitle>Aturan Otomasi Inbox</CardTitle></div>
        <Button size="sm" variant="secondary" onClick={() => setForm(emptyForm())}>
          <Plus className="h-4 w-4" /> Tambah Aturan
        </Button>
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-[13px] table-cards">
          <thead><tr className="border-b border-line text-left text-muted">
            <th className="py-2 pr-2 w-10">No</th><th className="py-2 pr-2">Aturan</th>
            <th className="py-2 pr-2">Pemicu</th><th className="py-2 pr-2">Aksi</th>
            <th className="py-2 pr-2">Prioritas</th><th className="py-2 pr-2">Status</th><th className="py-2 w-10" />
          </tr></thead>
          <tbody>
            {rules.length === 0 && <tr><td colSpan={7} className="py-3 text-muted">Belum ada aturan otomasi.</td></tr>}
            {rules.map((r, i) => (
              <tr key={r.id} className="border-b border-line/60">
                <td data-label="No" className="py-2 pr-2 text-muted">{i + 1}</td>
                <td data-label="Aturan" className="py-2 pr-2 font-semibold text-ink">{r.name}</td>
                <td data-label="Pemicu" className="py-2 pr-2 text-muted">{TRIGGER_LABEL[r.triggerType] ?? r.triggerType}: “{r.triggerValue}”</td>
                <td data-label="Aksi" className="py-2 pr-2 text-muted">{(r.actions ?? []).map(describeAction).join(', ')}</td>
                <td data-label="Prioritas" className="py-2 pr-2 text-muted">{r.priority}</td>
                <td data-label="Status" className="py-2 pr-2"><Badge tone={r.isActive ? 'green' : 'gray'}>{r.isActive ? 'Aktif' : 'Nonaktif'}</Badge></td>
                <td data-label="Aksi" className="py-2">
                  <ActionMenu label={`Menu aturan ${r.name}`} items={[
                    { label: 'Ubah', icon: Pencil, onClick: () => setForm({ ...r }) },
                    { label: r.isActive ? 'Nonaktifkan' : 'Aktifkan', icon: Power, onClick: () => toggle(r) },
                    { label: 'Hapus', icon: Trash2, danger: true, onClick: () => setDeleteRule(r) },
                  ]} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {logs.length > 0 && (
        <>
          <h3 className="mt-6 text-[14px] font-bold text-ink">Log Eksekusi Terakhir</h3>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-[13px] table-cards">
              <thead><tr className="border-b border-line text-left text-muted">
                <th className="py-2 pr-2 w-10">No</th><th className="py-2 pr-2">Waktu</th>
                <th className="py-2 pr-2">Aturan</th><th className="py-2 pr-2">Hasil</th><th className="py-2">Detail</th>
              </tr></thead>
              <tbody>
                {logs.map((l, i) => (
                  <tr key={l.id} className="border-b border-line/60">
                    <td data-label="No" className="py-2 pr-2 text-muted">{i + 1}</td>
                    <td data-label="Waktu" className="py-2 pr-2 text-muted">{new Date(l.createdAt).toLocaleString('id-ID')}</td>
                    <td data-label="Aturan" className="py-2 pr-2 text-ink">{l.ruleName ?? '—'}</td>
                    <td data-label="Hasil" className="py-2 pr-2"><Badge tone={l.status === 'EXECUTED' ? 'green' : l.status === 'FAILED' ? 'red' : 'gray'}>{l.status}</Badge></td>
                    <td data-label="Detail" className="py-2 text-muted">{l.detail ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Modal open={!!form} onClose={() => setForm(null)} title={form?.id ? 'Ubah Aturan Otomasi' : 'Tambah Aturan Otomasi'} wide>
        {form && (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Nama aturan">
                <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Contoh: Kata harga → tim CS" />
              </Field>
              <Field label="Prioritas (kecil jalan dulu)">
                <input type="number" min={0} max={999} className="input w-full" value={form.priority}
                  onChange={(e) => setForm({ ...form, priority: Number(e.target.value) || 0 })} />
              </Field>
              <Field label="Pemicu">
                <select className="input w-full" value={form.triggerType}
                  onChange={(e) => setForm({ ...form, triggerType: e.target.value, triggerValue: e.target.value === 'STATUS_CHANGED' ? 'RESOLVED' : '' })}>
                  <option value="KEYWORD">Kata kunci pesan masuk</option>
                  <option value="TAG_ADDED">Label dipasang</option>
                  <option value="STATUS_CHANGED">Status berubah</option>
                </select>
              </Field>
              <Field label={form.triggerType === 'KEYWORD' ? 'Kata/frasa' : form.triggerType === 'TAG_ADDED' ? 'Nama label' : 'Status baru'}>
                {form.triggerType === 'STATUS_CHANGED' ? (
                  <select className="input w-full" value={form.triggerValue} onChange={(e) => setForm({ ...form, triggerValue: e.target.value })}>
                    <option value="NEW">Baru</option><option value="IN_PROGRESS">Proses</option><option value="RESOLVED">Selesai</option>
                  </select>
                ) : (
                  <Input value={form.triggerValue} onChange={(e) => setForm({ ...form, triggerValue: e.target.value })} />
                )}
              </Field>
              <Field label="Syarat kanal (opsional)">
                <select className="input w-full" value={form.conditionChannel ?? ''}
                  onChange={(e) => setForm({ ...form, conditionChannel: e.target.value || null })}>
                  <option value="">Semua kanal</option>
                  <option value="WHATSAPP">WhatsApp</option><option value="FACEBOOK">Facebook</option>
                  <option value="INSTAGRAM">Instagram</option><option value="WEBSITE">Website</option>
                </select>
              </Field>
              <Field label="Jeda per percakapan (menit)">
                <input type="number" min={0} max={10080} className="input w-full" value={form.cooldownMinutes}
                  onChange={(e) => setForm({ ...form, cooldownMinutes: Number(e.target.value) || 0 })} />
              </Field>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[13px] font-semibold text-ink">Aksi</p>
                {form.actions.length < 5 && (
                  <Button size="sm" variant="secondary" onClick={() => setForm({ ...form, actions: [...form.actions, { type: 'add_tag', tagName: '' }] })}>
                    <Plus className="h-4 w-4" /> Aksi
                  </Button>
                )}
              </div>
              <div className="space-y-2">
                {form.actions.map((a, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2">
                    <select className="input !w-auto" value={a.type} onChange={(e) => {
                      const t = e.target.value;
                      setAction(i, t === 'assign_agent' ? { type: t, userId: agents[0]?.id ?? '' }
                        : t === 'assign_team' ? { type: t, teamId: teams[0]?.id ?? '' }
                        : t === 'add_tag' ? { type: t, tagName: '' }
                        : t === 'set_status' ? { type: t, status: 'IN_PROGRESS' }
                        : { type: 'reply', text: '' });
                    }}>
                      <option value="assign_agent">Tugaskan ke agen</option>
                      <option value="assign_team">Tugaskan ke tim</option>
                      <option value="add_tag">Pasang label</option>
                      <option value="set_status">Ubah status</option>
                      <option value="reply">Balas otomatis</option>
                    </select>
                    {a.type === 'assign_agent' && (
                      <select className="input !w-auto flex-1" value={a.userId} onChange={(e) => setAction(i, { type: 'assign_agent', userId: e.target.value })}>
                        {agents.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    )}
                    {a.type === 'assign_team' && (
                      <select className="input !w-auto flex-1" value={a.teamId} onChange={(e) => setAction(i, { type: 'assign_team', teamId: e.target.value })}>
                        {teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    )}
                    {a.type === 'add_tag' && (
                      <Input className="flex-1" value={a.tagName} placeholder="Nama label"
                        onChange={(e) => setAction(i, { type: 'add_tag', tagName: e.target.value })} />
                    )}
                    {a.type === 'set_status' && (
                      <select className="input !w-auto flex-1" value={a.status} onChange={(e) => setAction(i, { type: 'set_status', status: e.target.value })}>
                        <option value="NEW">Baru</option><option value="IN_PROGRESS">Proses</option><option value="RESOLVED">Selesai</option>
                      </select>
                    )}
                    {a.type === 'reply' && (
                      <Input className="flex-1" value={a.text} placeholder="Teks balasan, {{nama}} = nama pelanggan"
                        onChange={(e) => setAction(i, { type: 'reply', text: e.target.value })} />
                    )}
                    {form.actions.length > 1 && (
                      <button className="btn-ghost !px-2" aria-label="Hapus aksi"
                        onClick={() => setForm({ ...form, actions: form.actions.filter((_, j) => j !== i) })}>
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-semibold text-ink">
              <input type="checkbox" className="h-4 w-4 rounded accent-brand" checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
              Aturan aktif
            </label>
            <div className="flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setForm(null)}>Batal</button>
              <Button onClick={save} disabled={!form.name.trim() || !form.triggerValue.trim()}>Simpan Aturan</Button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog open={!!deleteRule} onClose={() => setDeleteRule(null)}
        title="Hapus aturan otomasi?"
        message={`Aturan ${deleteRule?.name ?? ''} akan dihapus permanen. Log eksekusi tetap tersimpan.`}
        confirmLabel="Hapus"
        onConfirm={async () => {
          if (!deleteRule) return;
          const r = await fetch(`/api/inbox/automation-rules/${deleteRule.id}`, { method: 'DELETE' });
          const j = await r.json();
          if (!j.success) toast.error(j.message); else { toast.success('Aturan dihapus.'); load(); }
          setDeleteRule(null);
        }} />
    </Card>
  );
}
