'use client';

// Modal Buat Lead — Fase 1 CRM milestone C. Dipakai kanban (pilih
// pelanggan) dan detail pelanggan (pelanggan terkunci). Stage dari
// GET /api/leads, pemilik dari /api/assignable-members?for=crm;
// simpan lewat POST /api/leads (server menyinkronkan Customer.stage).
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input, Field } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { CustomerPicker, type PickedCustomer } from './CustomerPicker';

interface StageOption {
  id: string;
  name: string;
}
interface Member {
  id: string;
  name: string;
  role: string | null;
}

export function LeadModal({
  open,
  onClose,
  onSaved,
  fixedCustomer,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  fixedCustomer?: PickedCustomer | null;
}) {
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const [stages, setStages] = useState<StageOption[]>([]);
  const [stageId, setStageId] = useState('');
  const [value, setValue] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [members, setMembers] = useState<Member[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCustomer(fixedCustomer ?? null);
    setValue('');
    setOwnerId('');
    let alive = true;
    fetch('/api/leads')
      .then((r) => r.json())
      .then((j) => {
        if (!alive || !j.success) return;
        setStages(j.data.map((s: StageOption) => ({ id: s.id, name: s.name })));
        setStageId(j.data[0]?.id ?? '');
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
  }, [open, fixedCustomer]);

  async function save() {
    if (!customer || busy) return;
    setBusy(true);
    try {
      const r = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: customer.id,
          stageId: stageId || undefined,
          value: value ? Number(value) : undefined,
          ownerId: ownerId || undefined,
        }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(`Lead ${customer.name} dibuat.`);
      onClose();
      onSaved();
    } catch (e: any) {
      toast.error(e.message || 'Gagal membuat lead.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Buat Lead">
      <div className="space-y-4">
        <Field label="Pelanggan">
          {fixedCustomer ? (
            <p className="text-[13.5px] font-semibold text-ink">{fixedCustomer.name}</p>
          ) : (
            <CustomerPicker value={customer} onChange={setCustomer} />
          )}
        </Field>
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
          <Field label="Nilai peluang (Rp)" optional>
            <Input
              type="number"
              min={0}
              placeholder="5000000"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </Field>
        </div>
        <Field label="Pemilik" optional>
          <select className="input" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
            <option value="">Pemilik pelanggan / saya sendiri</option>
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
          <Button onClick={save} loading={busy} disabled={!customer}>
            Buat Lead
          </Button>
        </div>
      </div>
    </Modal>
  );
}
