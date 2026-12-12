'use client';

// Modal Buat/Ubah Deal — Fase 1 CRM milestone C. Dipakai detail
// pelanggan (pelanggan terkunci) dan kanban (pilih pelanggan).
// Stage dari GET /api/deals, pemilik dari assignable-members;
// simpan lewat POST /api/deals atau PUT /api/deals/:id.
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input, Field } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { DEAL_STATUSES, DEAL_STATUS_LABELS } from '@/lib/crm/pipeline';
import { CustomerPicker, type PickedCustomer } from './CustomerPicker';

export interface DealFormValue {
  id: string;
  title: string;
  value: number | null;
  stageId: string;
  status: string;
  expectedCloseAt: string | null;
  ownerId: string | null;
  customerId: string;
}

interface StageOption {
  id: string;
  name: string;
}
interface Member {
  id: string;
  name: string;
  role: string | null;
}

function toDateInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

export function DealModal({
  open,
  onClose,
  onSaved,
  fixedCustomer,
  editing,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  fixedCustomer?: PickedCustomer | null;
  editing?: DealFormValue | null;
}) {
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const [title, setTitle] = useState('');
  const [value, setValue] = useState('');
  const [stages, setStages] = useState<StageOption[]>([]);
  const [stageId, setStageId] = useState('');
  const [status, setStatus] = useState('OPEN');
  const [closeAt, setCloseAt] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [members, setMembers] = useState<Member[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCustomer(fixedCustomer ?? null);
    setTitle(editing?.title ?? '');
    setValue(editing?.value != null ? String(editing.value) : '');
    setStageId(editing?.stageId ?? '');
    setStatus(editing?.status ?? 'OPEN');
    setCloseAt(toDateInput(editing?.expectedCloseAt ?? null));
    setOwnerId(editing?.ownerId ?? '');
    let alive = true;
    fetch('/api/deals')
      .then((r) => r.json())
      .then((j) => {
        if (!alive || !j.success) return;
        setStages(j.data.stages);
        if (!editing) setStageId(j.data.stages[0]?.id ?? '');
      })
      .catch(() => {});
    fetch('/api/assignable-members?for=crm')
      .then((r) => r.json())
      .then((j) => {
        if (alive && j.success) setMembers(j.data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, fixedCustomer, editing]);

  async function save() {
    if (busy || !title.trim()) return;
    if (!editing && !customer) return;
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        title: title.trim(),
        value: value === '' ? null : Number(value),
        stageId: stageId || undefined,
        status,
        expectedCloseAt: closeAt || null,
        ownerId: ownerId || null,
      };
      if (!editing) payload.customerId = customer!.id;
      const r = await fetch(editing ? `/api/deals/${editing.id}` : '/api/deals', {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(editing ? 'Deal diperbarui.' : 'Deal dibuat.');
      onClose();
      onSaved();
    } catch (e: any) {
      toast.error(e.message || 'Gagal menyimpan deal.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={editing ? 'Ubah Deal' : 'Buat Deal'}>
      <div className="space-y-4">
        {!editing && (
          <Field label="Pelanggan">
            {fixedCustomer ? (
              <p className="text-[13.5px] font-semibold text-ink">{fixedCustomer.name}</p>
            ) : (
              <CustomerPicker value={customer} onChange={setCustomer} />
            )}
          </Field>
        )}
        <Field label="Judul deal">
          <Input
            placeholder="Contoh: Paket Pro 12 bulan"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Nilai (Rp)" optional>
            <Input
              type="number"
              min={0}
              placeholder="5000000"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </Field>
          <Field label="Tanggal closing" optional>
            <Input type="date" value={closeAt} onChange={(e) => setCloseAt(e.target.value)} />
          </Field>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Tahap">
            <select className="input" value={stageId} onChange={(e) => setStageId(e.target.value)}>
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Status">
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
              {DEAL_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {DEAL_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Pemilik" optional>
          <select className="input" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
            <option value="">{editing ? '— Tanpa pemilik —' : 'Pemilik pelanggan / saya sendiri'}</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.role ? ` (${m.role})` : ''}
              </option>
            ))}
          </select>
        </Field>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Batal
          </button>
          <Button onClick={save} loading={busy} disabled={!title.trim() || (!editing && !customer)}>
            {editing ? 'Simpan Perubahan' : 'Buat Deal'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
