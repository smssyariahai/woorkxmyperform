'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Card, CardTitle, Badge, Avatar } from '@/components/ui/primitives';
import { Field } from '@/components/ui/input';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/search';
import { ListFilter, type ListFilterKind, type ListFilterValue } from '@/components/ui/ListFilter';
import { Plus, Pencil, Power, KeyRound, UserCog, ShieldCheck, Trash2 } from 'lucide-react';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { cn } from '@/lib/utils';

interface Member {
  id: string;
  user: { id: string; name: string; email: string; phone: string | null; avatar: string | null; status: string; isSuperAdmin: boolean };
  role: { id: string; name: string };
  department: { id: string; name: string } | null;
  jobTitle: string | null;
  status: string;
}

export function UsersClient({ perms, isSuperAdmin, currentUserId }: { perms: string[]; isSuperAdmin: boolean; currentUserId: string }) {
  const router = useRouter();
  const [items, setItems] = useState<Member[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [depts, setDepts] = useState<any[]>([]);
  const [q, setQ] = useState('');
  const [roleId, setRoleId] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [modal, setModal] = useState<null | 'role' | 'reset' | 'super'>(null);
  const [sel, setSel] = useState<Member | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', roleId: '', departmentId: '', jobTitle: '' });

  const can = (...ks: string[]) => perms.includes('*') || ks.some((k) => perms.includes(k));

  const rowStart = (page - 1) * 15;

  const load = useCallback(async () => {
    const params = new URLSearchParams({ page: String(page), perPage: '15' });
    if (q.trim()) params.set('q', q.trim());
    if (roleId) params.set('roleId', roleId);
    if (status) params.set('status', status);
    const r = await fetch(`/api/admin/users?${params}`);
    const j = await r.json();
    if (j.success) {
      setItems(j.data.items);
      setTotalPages(j.data.totalPages);
    }
  }, [page, q, roleId, status]);

  const loadRefs = useCallback(async () => {
    const [rr, dd] = await Promise.all([
      fetch('/api/admin/roles').then((r) => r.json()).catch(() => null),
      fetch('/api/admin/departments').then((r) => r.json()).catch(() => null),
    ]);
    if (rr?.success) setRoles(rr.data);
    if (dd?.success) setDepts(dd.data);
  }, []);

  useEffect(() => { loadRefs(); }, [loadRefs]);
  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  // Bar filter "Tambah filter..." (ListFilter): nilai + semantik SAMA seperti
  // kontrol lama (q / roleId / status, via GET /api/admin/users);
  // hanya tampilannya yang diganti. Semua kontrol lama me-reset ke hal. 1.
  function applyFilter(key: string, value: ListFilterValue) {
    if (key === 'q') setQ(value as string);
    else if (key === 'roleId') setRoleId(value as string);
    else if (key === 'status') setStatus(value as string);
    setPage(1);
  }

  function removeFilter(key: string) {
    applyFilter(key, '');
  }

  function resetFilters() {
    setQ('');
    setRoleId('');
    setStatus('');
    setPage(1);
  }

  const filterKinds: ListFilterKind[] = [
    {
      key: 'q',
      label: 'Pencarian',
      type: 'search',
      placeholder: 'Cari nama / email…',
      value: q,
    },
    {
      key: 'roleId',
      label: 'Role',
      type: 'select',
      options: roles.map((r: any) => ({ value: r.id, label: r.name })),
      value: roleId,
    },
    {
      key: 'status',
      label: 'Status',
      type: 'select',
      options: [
        { value: 'ACTIVE', label: 'Aktif' },
        { value: 'INACTIVE', label: 'Nonaktif' },
      ],
      value: status,
    },
  ];

  async function toggleActive(m: Member) {
    const active = m.status !== 'ACTIVE';
    if (!confirm(`${active ? 'Aktifkan' : 'Nonaktifkan'} akun ${m.user.name}?`)) return;
    try {
      const r = await fetch(`/api/admin/users/${m.id}/deactivate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(`Akun ${active ? 'diaktifkan' : 'dinonaktifkan'}.`);
      load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengubah status.');
    }
  }

  async function deleteUser(m: Member) {
    if (!confirm(`Hapus ${m.user.name} dari kantor ini?\n\nTindakan ini permanen — akunnya tidak lagi bisa mengakses kantor ini, dan data kepegawaian serta hak akses modulnya di kantor ini ikut terhapus.`)) return;
    try {
      const r = await fetch(`/api/admin/users/${m.id}`, { method: 'DELETE' });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(`${m.user.name} dihapus dari kantor.`);
      load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal menghapus pengguna.');
    }
  }

  async function submitRole() {
    if (!sel || !form.roleId) return;
    if (!confirm(`Ubah role ${sel.user.name} menjadi ${roles.find((r) => r.id === form.roleId)?.name}?`)) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/admin/users/${sel.id}/role`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roleId: form.roleId }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Role diperbarui.');
      setModal(null);
      load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengubah role.');
    } finally {
      setBusy(false);
    }
  }

  async function submitSuper() {
    if (!sel) return;
    const target = !sel.user.isSuperAdmin;
    if (!confirm(target
      ? `Jadikan ${sel.user.name} sebagai Administrator Pusat?\n\nIa akan mendapat akses penuh: semua kantor, paket & billing, Saldo AI-Agent, Pengaturan Sistem, dan hapus kantor.`
      : `Cabut status Administrator Pusat dari ${sel.user.name}?\n\nIa kehilangan akses ke semua menu pusat (kelola kantor, billing, Saldo AI-Agent, Pengaturan Sistem).`)) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/admin/users/${sel.id}/super-admin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isSuperAdmin: target }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(target ? `${sel.user.name} kini Administrator Pusat.` : `Status Administrator Pusat ${sel.user.name} dicabut.`);
      setModal(null);
      load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengubah status Administrator Pusat.');
    } finally {
      setBusy(false);
    }
  }

  async function submitReset() {
    if (!sel || form.password.length < 10) {
      toast.error('Password minimal 10 karakter.');
      return;
    }
    setBusy(true);
    try {
      const r = await fetch(`/api/admin/users/${sel.id}/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: form.password }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Password direset.');
      setModal(null);
    } catch (e: any) {
      toast.error(e.message || 'Gagal me-reset password.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold text-ink">Pengguna</h1>
        </div>
        {can('USERS_CREATE') && (
          <Link href="/admin-kantor/users/new" className="btn-primary !py-2 text-[13px]">
            <Plus className="h-4 w-4" /> Tambah Pengguna
          </Link>
        )}
      </div>

      <ListFilter kinds={filterKinds} onApply={applyFilter} onRemove={removeFilter} onReset={resetFilters} />

      <Card className="!p-0 overflow-x-auto">
        <table className="table table-cards">
          <thead>
            <tr><th className="w-11 !px-3 !text-center !normal-case">No</th><th>Nama</th><th>Email</th><th>Role</th><th>Divisi</th><th>Jabatan</th><th>Status</th><th className="!text-right">Aksi</th></tr>
          </thead>
          <tbody>
            {items.map((m, idx) => (
              <tr key={m.id}>
                <td data-label="No" className="!px-3 text-center text-muted">{rowStart + idx + 1}</td>
                <td data-label="Nama" className="font-medium text-ink">
                  <span className="inline-flex items-center gap-2.5">
                    <Avatar name={m.user.name} size={32} src={m.user.avatar} />
                    {m.user.name}
                  </span>
                </td>
                <td data-label="Email" className="text-muted">{m.user.email}</td>
                <td data-label="Role">
                  {/* Hanya role kantor yang tampil di sini. Status platform
                      (Administrator Pusat) sengaja tidak ditampilkan di daftar
                      pengguna tenant — akun platform difokuskan ke /admin. */}
                  <Badge tone="blue">{m.role.name}</Badge>
                </td>
                <td data-label="Divisi" className="text-muted">{m.department?.name ?? '—'}</td>
                <td data-label="Jabatan" className="text-muted">{m.jobTitle ?? '—'}</td>
                <td data-label="Status"><Badge tone={m.status === 'ACTIVE' ? 'green' : 'gray'}>{m.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif'}</Badge></td>
                <td data-label="Aksi" className="!text-right">
                  <ActionMenu
                    items={[
                      { label: 'Edit', icon: Pencil, hidden: !can('USERS_UPDATE'), onClick: () => router.push(`/admin-kantor/users/${m.id}`) },
                      { label: 'Ubah role', icon: UserCog, hidden: !can('USERS_ASSIGN_ROLE'), onClick: () => { setSel(m); setForm((f) => ({ ...f, roleId: m.role.id })); setModal('role'); } },
                      { label: m.user.isSuperAdmin ? 'Cabut Administrator Pusat' : 'Jadikan Administrator Pusat', icon: ShieldCheck, hidden: !isSuperAdmin, onClick: () => { setSel(m); setModal('super'); } },
                      { label: 'Reset password', icon: KeyRound, hidden: !can('USERS_UPDATE'), onClick: () => { setSel(m); setForm((f) => ({ ...f, password: '' })); setModal('reset'); } },
                      { label: m.status === 'ACTIVE' ? 'Nonaktifkan' : 'Aktifkan', icon: Power, hidden: !can('USERS_DEACTIVATE'), onClick: () => toggleActive(m) },
                      { divider: true },
                      { label: 'Hapus pengguna', icon: Trash2, danger: true, hidden: !(can('USERS_DELETE') && m.user.id !== currentUserId), onClick: () => deleteUser(m) },
                    ]}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {items.length === 0 && <p className="text-sm text-muted text-center py-8">Tidak ada pengguna.</p>}
        <Pagination page={page} totalPages={totalPages} onPage={setPage} />
      </Card>

      {/* Modal ubah role */}
      {modal === 'role' && sel && (
        <Modal title={`Ubah Role — ${sel.user.name}`} onClose={() => setModal(null)}>
          <Field label="Role baru">
            <select value={form.roleId} onChange={(e) => setForm({ ...form, roleId: e.target.value })} className="input">
              {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Field>
          <p className="text-[12.5px] text-muted mt-3">Permission yang diberikan mengikuti role baru. Perubahan berlaku pada permintaan berikutnya.</p>
          <ModalFoot onClose={() => setModal(null)} onSave={submitRole} busy={busy} saveLabel="Ubah Role" />
        </Modal>
      )}

      {/* Modal Administrator Pusat */}
      {modal === 'super' && sel && (
        <Modal title={`Administrator Pusat — ${sel.user.name}`} onClose={() => setModal(null)}>
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-sm">
              <span className="text-muted">Status saat ini:</span>
              {sel.user.isSuperAdmin
                ? <Badge tone="amber">Administrator Pusat</Badge>
                : <Badge tone="gray">Bukan Administrator Pusat</Badge>}
            </div>
            <p className="text-[13px] text-muted leading-relaxed">
              Administrator Pusat adalah status global akun (berlaku di semua kantor, terpisah dari role kantor).
              Pemegangnya dapat membuka menu pusat: kelola semua kantor, paket &amp; billing, Saldo AI-Agent,
              Pengaturan Sistem, dan menghapus kantor.
            </p>
            {sel.user.id === currentUserId && sel.user.isSuperAdmin && (
              <p className="text-[12.5px] text-amber-600 bg-amber-50 rounded-btn px-3 py-2">
                Ini akun Anda sendiri — statusnya tidak dapat dicabut dari sini agar Anda tidak terkunci dari akses pusat.
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button onClick={() => setModal(null)} className="btn-ghost !py-2 text-[13px]">Batal</button>
            {!(sel.user.id === currentUserId && sel.user.isSuperAdmin) && (
              <button onClick={submitSuper} disabled={busy} className={cn('btn-primary !py-2 text-[13px]', !sel.user.isSuperAdmin ? '' : '!bg-red-600 hover:!bg-red-700')}>
                {busy ? 'Menyimpan…' : sel.user.isSuperAdmin ? 'Cabut Status' : 'Jadikan Administrator Pusat'}
              </button>
            )}
          </div>
        </Modal>
      )}

      {/* Modal reset password */}
      {modal === 'reset' && sel && (
        <Modal title={`Reset Password — ${sel.user.name}`} onClose={() => setModal(null)}>
          <Field label="Password baru (min. 8 karakter)">
            <Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </Field>
          <p className="text-[12.5px] text-muted mt-3">Sesi aktif pengguna akan dicabut.</p>
          <ModalFoot onClose={() => setModal(null)} onSave={submitReset} busy={busy} saveLabel="Reset" />
        </Modal>
      )}
    </div>
  );
}

function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-brand-900/45" onClick={onClose} />
      <div className="relative card w-full max-w-lg p-6 shadow-pop space-y-4 max-h-[90vh] overflow-y-auto">
        <CardTitle>{title}</CardTitle>
        {children}
      </div>
    </div>
  );
}

function ModalFoot({ onClose, onSave, busy, saveLabel }: { onClose: () => void; onSave: () => void; busy: boolean; saveLabel: string }) {
  return (
    <div className="flex justify-end gap-2 pt-2">
      <button onClick={onClose} className="btn-ghost !py-2 text-[13px]">Batal</button>
      <button onClick={onSave} disabled={busy} className="btn-primary !py-2 text-[13px]">
        {busy ? 'Menyimpan…' : saveLabel}
      </button>
    </div>
  );
}
