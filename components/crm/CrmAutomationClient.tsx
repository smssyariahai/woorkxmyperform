'use client';

// Otomasi CRM Fase 4: tabel aturan bernomor + modal + toggle + log.
// API /api/crm/automation-rules + /api/crm/automation-logs.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Card, Badge } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { Input, Field } from '@/components/ui/input';
import { Skeleton, ErrorState, EmptyState } from '@/components/ui/states';
import { Modal, ConfirmDialog } from '@/components/ui/modal';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Plus, Pencil, Trash2, Power } from 'lucide-react';
import {
  CRM_AUTOMATION_TRIGGERS, CRM_TRIGGER_LABEL, describeCrmAction,
  type CrmAutomationAction,
} from '@/lib/crm/automation-meta';
import { LEAD_STAGE_NAMES } from '@/lib/crm/pipeline';

interface Rule {
  id: string; name: string; isActive: boolean; priority: number;
  triggerType: string; conditions: Record<string, any>;
  actions: CrmAutomationAction[]; cooldownMinutes: number;
}
interface Log {
  id: string; ruleName: string | null; customerName: string | null;
  triggerType: string; status: string; detail: string | null; createdAt: string;
}

const STATUS_TONE: Record<string, 'green' | 'amber' | 'red' | 'gray'> = {
  EXECUTED: 'green', SKIPPED: 'amber', FAILED: 'red',
};

interface FormState {
  id?: string; name: string; triggerType: string; cooldownMinutes: number;
  condStage: string; condOwnerId: string; condTagName: string; condSource: string;
  condMinDealValue: string;
  actionType: string; actionUserId: string; actionTeamId: string;
  actionTemplateId: string; actionDays: number; actionNotes: string;
}

const emptyForm = (): FormState => ({
  name: '', triggerType: 'LEAD_CREATED_WA', cooldownMinutes: 1440,
  condStage: '', condOwnerId: '', condTagName: '', condSource: '', condMinDealValue: '',
  actionType: 'assign_owner', actionUserId: '', actionTeamId: '',
  actionTemplateId: '', actionDays: 1, actionNotes: '',
});

export function CrmAutomationClient() {
  const [rules, setRules] = useState<Rule[]>([]);
  const [logs, setLogs] = useState<Log[]>([]);
  const [members, setMembers] = useState<Array<{ id: string; name: string }>>([]);
  const [teams, setTeams] = useState<Array<{ id: string; name: string }>>([]);
  const [templates, setTemplates] = useState<Array<{ id: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState<FormState | null>(null);
  const [deleting, setDeleting] = useState<Rule | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [r, l, m, t, tpl] = await Promise.all([
        fetch('/api/crm/automation-rules').then((x) => x.json()),
        fetch('/api/crm/automation-logs').then((x) => x.json()).catch(() => ({})),
        fetch('/api/assignable-members?for=crm').then((x) => x.json()).catch(() => ({})),
        fetch('/api/inbox/teams').then((x) => x.json()).catch(() => ({})),
        fetch('/api/templates').then((x) => x.json()).catch(() => ({})),
      ]);
      if (!r.success) throw new Error(r.message);
      setRules(r.data);
      if (l.success) setLogs(l.data.slice(0, 30));
      if (m.success) setMembers(m.data);
      if (t.success) setTeams(t.data);
      if (tpl.success) setTemplates(Array.isArray(tpl.data) ? tpl.data : tpl.data?.items ?? []);
    } catch (e: any) {
      setError(e.message || 'Gagal memuat aturan otomasi CRM.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  function openEdit(rule: Rule) {
    const a = rule.actions[0] as any;
    setForm({
      id: rule.id, name: rule.name, triggerType: rule.triggerType,
      cooldownMinutes: rule.cooldownMinutes,
      condStage: rule.conditions.stage ?? '', condOwnerId: rule.conditions.ownerId ?? '',
      condTagName: rule.conditions.tagName ?? '', condSource: rule.conditions.source ?? '',
      condMinDealValue: rule.conditions.minDealValue?.toString() ?? '',
      actionType: a?.type ?? 'assign_owner',
      actionUserId: a?.userId ?? '', actionTeamId: a?.teamId ?? '',
      actionTemplateId: a?.templateId ?? '', actionDays: a?.days ?? 1,
      actionNotes: a?.notes ?? a?.message ?? '',
    });
  }

  async function save() {
    if (!form) return;
    const conditions: Record<string, unknown> = {};
    if (form.condStage) conditions.stage = form.condStage;
    if (form.condOwnerId) conditions.ownerId = form.condOwnerId;
    if (form.condTagName.trim()) conditions.tagName = form.condTagName.trim();
    if (form.condSource.trim()) conditions.source = form.condSource.trim();
    if (form.condMinDealValue) conditions.minDealValue = Number(form.condMinDealValue);
    let action: Record<string, unknown>;
    if (form.actionType === 'assign_owner') action = { type: 'assign_owner', userId: form.actionUserId };
    else if (form.actionType === 'notify') {
      action = {
        type: 'notify',
        ...(form.actionTeamId ? { teamId: form.actionTeamId } : { userId: form.actionUserId }),
        ...(form.actionNotes.trim() ? { message: form.actionNotes.trim() } : {}),
      };
    } else if (form.actionType === 'send_template') {
      action = { type: 'send_template', templateId: form.actionTemplateId };
    } else {
      action = {
        type: 'create_followup', days: form.actionDays,
        ...(form.actionNotes.trim() ? { notes: form.actionNotes.trim() } : {}),
        ...(form.actionUserId ? { assignedToId: form.actionUserId } : {}),
      };
    }
    setBusy(true);
    try {
      const r = await fetch(form.id ? `/api/crm/automation-rules/${form.id}` : '/api/crm/automation-rules', {
        method: form.id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name, triggerType: form.triggerType,
          cooldownMinutes: form.cooldownMinutes, conditions, actions: [action],
        }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Aturan otomasi CRM tersimpan.');
      setForm(null); load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal menyimpan aturan.');
    } finally {
      setBusy(false);
    }
  }

  async function toggle(rule: Rule) {
    const r = await fetch(`/api/crm/automation-rules/${rule.id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: !rule.isActive }),
    });
    const j = await r.json();
    if (!j.success) toast.error(j.message); else load();
  }

  async function remove() {
    if (!deleting) return;
    const r = await fetch(`/api/crm/automation-rules/${deleting.id}`, { method: 'DELETE' });
    const j = await r.json();
    if (!j.success) toast.error(j.message);
    else { toast.success('Aturan dihapus.'); setDeleting(null); load(); }
  }

  const set = (patch: Partial<FormState>) => setForm((f) => (f ? { ...f, ...patch } : f));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[22px] font-bold text-ink">Otomasi CRM</h1>
        <div className="flex gap-2">
          <Link href="/crm/laporan" className="btn-secondary">Laporan CRM</Link>
          <Button onClick={() => setForm(emptyForm())}>
            <Plus className="h-4 w-4" /> Tambah Aturan
          </Button>
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-48 w-full" />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : rules.length === 0 ? (
        <EmptyState
          title="Belum ada aturan otomasi CRM"
          description="Buat aturan pertama: misalnya lead baru dari WhatsApp langsung ditugaskan ke pemilik."
          action={<Button onClick={() => setForm(emptyForm())}><Plus className="h-4 w-4" /> Tambah Aturan</Button>}
        />
      ) : (
        <div className="table-wrap">
          <table className="table table-cards">
            <thead>
              <tr>
                <th className="w-11 !px-3 !text-center !normal-case">No</th>
                <th>Nama</th><th>Pemicu</th><th>Kondisi</th><th>Aksi</th><th>Status</th>
                <th className="w-11" aria-label="Aksi baris" />
              </tr>
            </thead>
            <tbody>
              {rules.map((rule, i) => (
                <tr key={rule.id}>
                  <td data-label="No" className="!px-3 text-center text-muted">{i + 1}</td>
                  <td data-label="Nama" className="font-medium text-ink">{rule.name}</td>
                  <td data-label="Pemicu">{CRM_TRIGGER_LABEL[rule.triggerType] ?? rule.triggerType}</td>
                  <td data-label="Kondisi" className="text-muted">
                    {Object.entries(rule.conditions).length === 0
                      ? 'Semua'
                      : Object.entries(rule.conditions).map(([k, v]) => `${k}: ${v}`).join(', ')}
                  </td>
                  <td data-label="Aksi">{rule.actions.map(describeCrmAction).join(', ')}</td>
                  <td data-label="Status">
                    <Badge tone={rule.isActive ? 'green' : 'gray'}>
                      {rule.isActive ? 'Aktif' : 'Nonaktif'}
                    </Badge>
                  </td>
                  <td data-label="Aksi">
                    <ActionMenu
                      items={[
                        { label: rule.isActive ? 'Nonaktifkan' : 'Aktifkan', icon: Power, onClick: () => toggle(rule) },
                        { label: 'Ubah', icon: Pencil, onClick: () => openEdit(rule) },
                        { divider: true },
                        { label: 'Hapus', icon: Trash2, danger: true, onClick: () => setDeleting(rule) },
                      ]}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Card className="!p-0 overflow-hidden">
        <div className="px-5 pt-4 pb-2">
          <h2 className="text-[15px] font-semibold text-ink">Log eksekusi</h2>
        </div>
        {logs.length === 0 ? (
          <p className="px-5 pb-5 text-[13px] text-muted">Belum ada eksekusi tercatat.</p>
        ) : (
          <div className="table-wrap !border-0 !rounded-none">
            <table className="table table-cards">
              <thead>
                <tr>
                  <th className="w-11 !px-3 !text-center !normal-case">No</th>
                  <th>Waktu</th><th>Aturan</th><th>Pelanggan</th><th>Status</th><th>Keterangan</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log, i) => (
                  <tr key={log.id}>
                    <td data-label="No" className="!px-3 text-center text-muted">{i + 1}</td>
                    <td data-label="Waktu">{new Date(log.createdAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}</td>
                    <td data-label="Aturan">{log.ruleName ?? '-'}</td>
                    <td data-label="Pelanggan">{log.customerName ?? '-'}</td>
                    <td data-label="Status"><Badge tone={STATUS_TONE[log.status] ?? 'gray'}>{log.status}</Badge></td>
                    <td data-label="Keterangan" className="text-muted">{log.detail ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={!!form} onClose={() => setForm(null)} title={form?.id ? 'Ubah Aturan Otomasi CRM' : 'Tambah Aturan Otomasi CRM'}>
        {form ? (
          <div className="space-y-4">
            <Field label="Nama aturan">
              <Input value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Lead WA ke tim sales" />
            </Field>
            <Field label="Pemicu">
              <select className="input" value={form.triggerType} onChange={(e) => set({ triggerType: e.target.value })}>
                {CRM_AUTOMATION_TRIGGERS.map((t) => (
                  <option key={t} value={t}>{CRM_TRIGGER_LABEL[t]}</option>
                ))}
              </select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Kondisi stage (opsional)">
                <select className="input" value={form.condStage} onChange={(e) => set({ condStage: e.target.value })}>
                  <option value="">Semua stage</option>
                  {LEAD_STAGE_NAMES.map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </Field>
              <Field label="Kondisi pemilik (opsional)">
                <select className="input" value={form.condOwnerId} onChange={(e) => set({ condOwnerId: e.target.value })}>
                  <option value="">Semua pemilik</option>
                  <option value="none">Tanpa pemilik</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Kondisi label (opsional)">
                <Input value={form.condTagName} onChange={(e) => set({ condTagName: e.target.value })} placeholder="VIP" />
              </Field>
              <Field label="Kondisi sumber (opsional)">
                <Input value={form.condSource} onChange={(e) => set({ condSource: e.target.value })} placeholder="WHATSAPP" />
              </Field>
              <Field label="Nilai deal minimum (opsional)">
                <Input type="number" min="0" value={form.condMinDealValue} onChange={(e) => set({ condMinDealValue: e.target.value })} placeholder="1000000" />
              </Field>
              <Field label="Cooldown per pelanggan (menit)">
                <Input type="number" min="0" value={form.cooldownMinutes} onChange={(e) => set({ cooldownMinutes: Number(e.target.value) })} />
              </Field>
            </div>
            <Field label="Aksi">
              <select className="input" value={form.actionType} onChange={(e) => set({ actionType: e.target.value })}>
                <option value="assign_owner">Tugaskan pemilik</option>
                <option value="notify">Notifikasi pengguna/tim</option>
                <option value="send_template">Kirim template WhatsApp</option>
                <option value="create_followup">Buat follow-up</option>
              </select>
            </Field>
            {(form.actionType === 'assign_owner' || form.actionType === 'notify' || form.actionType === 'create_followup') && (
              <Field label={form.actionType === 'create_followup' ? 'Penanggung jawab follow-up (opsional)' : 'Pengguna tujuan'}>
                <select className="input" value={form.actionUserId} onChange={(e) => set({ actionUserId: e.target.value })}>
                  <option value="">Pilih pengguna</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              </Field>
            )}
            {form.actionType === 'notify' && (
              <Field label="Atau tim tujuan (opsional)">
                <select className="input" value={form.actionTeamId} onChange={(e) => set({ actionTeamId: e.target.value })}>
                  <option value="">Tanpa tim</option>
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </Field>
            )}
            {form.actionType === 'send_template' && (
              <Field label="Template WhatsApp">
                <select className="input" value={form.actionTemplateId} onChange={(e) => set({ actionTemplateId: e.target.value })}>
                  <option value="">Pilih template</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </Field>
            )}
            {form.actionType === 'create_followup' && (
              <Field label="Follow-up berapa hari lagi">
                <Input type="number" min="0" max="365" value={form.actionDays} onChange={(e) => set({ actionDays: Number(e.target.value) })} />
              </Field>
            )}
            {(form.actionType === 'notify' || form.actionType === 'create_followup') && (
              <Field label={form.actionType === 'notify' ? 'Pesan notifikasi (opsional, {{nama}})' : 'Catatan follow-up (opsional)'}>
                <Input value={form.actionNotes} onChange={(e) => set({ actionNotes: e.target.value })} />
              </Field>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setForm(null)}>Batal</button>
              <Button onClick={save} loading={busy}>Simpan Aturan</Button>
            </div>
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={remove}
        title="Hapus aturan otomasi?"
        message={deleting ? `Aturan “${deleting.name}” akan dihapus. Log eksekusi lama tetap tersimpan.` : ''}
      />
    </div>
  );
}
