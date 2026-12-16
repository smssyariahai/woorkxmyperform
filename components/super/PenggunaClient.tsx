'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardTitle, Badge } from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/useConfirm';
import { Input } from '@/components/ui/input';
import { KeyRound, X, Crown, Plus, Pencil } from 'lucide-react';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { ListFilter, type ListFilterKind, type ListFilterValue } from '@/components/ui/ListFilter';

/**
 * Satu baris = satu akun yang bisa masuk Administrator Pusat (/admin):
 * Super Admin (isSuperAdmin) ATAU pemegang peran platform. Pengguna kantor
 * biasa TIDAK ada di sini — mereka dikelola per-kantor dan terlihat di
 * detail tenant.
 */
interface PenggunaItem {
  userId: string;
  name: string;
  email: string;
  phone: string;
  userStatus: string;
  isSuperAdmin: boolean;
  platformRoles: string[];
  /** ID role platform yang dipegang (untuk edit dari modal Peran Platform). */
  platformRoleIds: string[];
  /** Baris ini adalah akun sendiri (tombol super admin disembunyikan). */
  isSelf: boolean;
  createdAt: string;
}

interface PlatformRole {
  id: string;
  name: string;
  description: string | null;
}

const PAGE_SIZE = 20;

export function PenggunaClient() {
  const { confirm, confirmDialog } = useConfirm();
  const [items, setItems] = useState<PenggunaItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState('');
  const [qDebounced, setQDebounced] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resetTarget, setResetTarget] = useState<PenggunaItem | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  // Tambah administrator
  const [showCreate, setShowCreate] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createEmail, setCreateEmail] = useState('');
  const [createPhone, setCreatePhone] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [createStatus, setCreateStatus] = useState('ACTIVE');
  const [createBusy, setCreateBusy] = useState(false);
  // Edit pengguna
  const [editTarget, setEditTarget] = useState<PenggunaItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  // Atur Peran Platform (modal dari menu ⋮ tiap baris)
  const [rolesTarget, setRolesTarget] = useState<PenggunaItem | null>(null);
  const [allRoles, setAllRoles] = useState<PlatformRole[]>([]);
  const [selRoleIds, setSelRoleIds] = useState<string[]>([]);
  const [rolesLoading, setRolesLoading] = useState(false);
  const [rolesBusy, setRolesBusy] = useState(false);

  // Debounce pencarian 400 ms (pola yang sama seperti PlatformAdminClient).
  useEffect(() => {
    const t = setTimeout(() => setQDebounced(q.trim()), 400);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async (p: number) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(p),
        perPage: String(PAGE_SIZE),
        q: qDebounced,
        status: statusFilter,
      });
      const r = await fetch(`/api/super/users?${params.toString()}`);
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      const d = j.data ?? j;
      setItems(d.items ?? []);
      setTotal(d.total ?? 0);
      setTotalPages(Math.max(1, d.totalPages ?? 1));
      setPage(d.page ?? p);
    } catch (e: any) {
      toast.error(e.message || 'Gagal memuat pengguna.');
    } finally {
      setLoading(false);
    }
  }, [qDebounced, statusFilter]);

  useEffect(() => { load(1); }, [load]);

  // Bar filter "Tambah filter..." (ListFilter) — semantik SAMA (q debounce
  // 400 ms + status, server-side). Reset ke hal. 1 tetap implisit via
  // load(1) di efek di atas, seperti sebelumnya.
  function applyFilter(key: string, value: ListFilterValue) {
    if (key === 'q') setQ(value as string);
    else if (key === 'status') setStatusFilter(value as string);
  }

  function removeFilter(key: string) {
    if (key === 'q') setQ('');
    else if (key === 'status') setStatusFilter('');
  }

  function resetFilters() {
    setQ('');
    setStatusFilter('');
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
      key: 'status',
      label: 'Status',
      type: 'select',
      options: [
        { value: '', label: 'Semua status' },
        { value: 'ACTIVE', label: 'Aktif' },
        { value: 'INACTIVE', label: 'Nonaktif' },
      ],
      value: statusFilter,
    },
  ];

  async function toggleSuperAdmin(u: PenggunaItem) {
    const makeSuper = !u.isSuperAdmin;
    if (!(await confirm({
      title: makeSuper ? 'Jadikan Administrator Pusat?' : 'Cabut Administrator Pusat?',
      message: makeSuper
        ? `${u.name} (${u.email}) akan mendapat akses penuh ke semua halaman /admin. Sesi aktifnya akan dicabut dan ia harus login ulang lewat pintu admin (/admin).`
        : `Status Administrator Pusat ${u.name} (${u.email}) akan dicabut. Sesi aktifnya akan dicabut dan ia harus login ulang.`,
      confirmLabel: makeSuper ? 'Ya, jadikan' : 'Ya, cabut',
    }))) return;
    const key = `super-${u.userId}`;
    setBusyId(key);
    try {
      const r = await fetch(`/api/super/users/${u.userId}/super-admin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isSuperAdmin: makeSuper }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(
        makeSuper
          ? `${u.name} kini Administrator Pusat. Minta ia login ulang lewat /admin.`
          : `Status Administrator Pusat ${u.name} dicabut.`
      );
      load(page);
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengubah status Administrator Pusat.');
    } finally {
      setBusyId(null);
    }
  }

  async function submitReset() {
    if (!resetTarget) return;
    if (newPassword.length < 10) { toast.error('Password baru minimal 10 karakter.'); return; }
    setResetBusy(true);
    try {
      const r = await fetch(`/api/super/users/${resetTarget.userId}/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: newPassword }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(`Password ${resetTarget.email} berhasil di-reset. Sesi aktif pengguna dicabut.`);
      setResetTarget(null);
      setNewPassword('');
    } catch (e: any) {
      toast.error(e.message || 'Gagal me-reset password.');
    } finally {
      setResetBusy(false);
    }
  }

  function openCreate() {
    setCreateName('');
    setCreateEmail('');
    setCreatePhone('');
    setCreatePassword('');
    setCreateStatus('ACTIVE');
    setShowCreate(true);
  }

  async function submitCreate() {
    const name = createName.trim();
    const email = createEmail.trim().toLowerCase();
    const phone = createPhone.replace(/\D/g, '');
    if (!name) { toast.error('Nama lengkap wajib diisi.'); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast.error('Format email tidak valid.'); return; }
    if (phone && (phone.length < 10 || phone.length > 15)) { toast.error('Nomor HP harus 8–15 digit angka.'); return; }
    if (createPassword.length < 10) { toast.error('Password awal minimal 10 karakter.'); return; }
    setCreateBusy(true);
    try {
      const r = await fetch('/api/super/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name, email, phone: phone || null,
          password: createPassword, status: createStatus,
        }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(`Administrator Pusat ${name} (${email}) berhasil ditambahkan.`);
      setShowCreate(false);
      load(page);
    } catch (e: any) {
      toast.error(e.message || 'Gagal menambah pengguna.');
    } finally {
      setCreateBusy(false);
    }
  }

  function openEdit(u: PenggunaItem) {
    setEditTarget(u);
    setEditName(u.name);
    setEditEmail(u.email);
    setEditPhone(u.phone ?? '');
  }

  async function submitEdit() {
    if (!editTarget) return;
    const name = editName.trim();
    const email = editEmail.trim().toLowerCase();
    const phone = editPhone.replace(/\D/g, '');
    if (!name) { toast.error('Nama tidak boleh kosong.'); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast.error('Format email tidak valid.'); return; }
    if (phone && (phone.length < 10 || phone.length > 15)) { toast.error('Nomor HP harus 8–15 digit angka.'); return; }
    setEditBusy(true);
    try {
      const r = await fetch(`/api/super/users/${editTarget.userId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name, email, phone: phone || null,
        }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(`Pengguna ${name} berhasil diubah.`);
      setEditTarget(null);
      load(page);
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengedit pengguna.');
    } finally {
      setEditBusy(false);
    }
  }

  async function openRoles(u: PenggunaItem) {
    setRolesTarget(u);
    setSelRoleIds(u.platformRoleIds ?? []);
    if (allRoles.length > 0) return;
    setRolesLoading(true);
    try {
      const r = await fetch('/api/super/platform-roles');
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setAllRoles(j.data ?? []);
    } catch (e: any) {
      toast.error(e.message || 'Gagal memuat daftar role platform.');
      setRolesTarget(null);
    } finally {
      setRolesLoading(false);
    }
  }

  async function submitRoles() {
    if (!rolesTarget) return;
    const prev = new Set(rolesTarget.platformRoleIds ?? []);
    const next = new Set(selRoleIds);
    const toAdd = [...next].filter((id) => !prev.has(id));
    const toRemove = [...prev].filter((id) => !next.has(id));
    if (toAdd.length === 0 && toRemove.length === 0) { setRolesTarget(null); return; }
    setRolesBusy(true);
    let firstError: string | null = null;
    for (const roleId of toAdd) {
      try {
        const r = await fetch('/api/super/platform-admins', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: rolesTarget.userId, roleId }),
        });
        const j = await r.json();
        if (!j.success) throw new Error(j.message);
      } catch (e: any) {
        firstError = firstError ?? (e.message || 'Gagal menugaskan role.');
      }
    }
    for (const roleId of toRemove) {
      try {
        const r = await fetch(`/api/super/platform-admins?userId=${rolesTarget.userId}&roleId=${roleId}`, { method: 'DELETE' });
        const j = await r.json();
        if (!j.success) throw new Error(j.message);
      } catch (e: any) {
        firstError = firstError ?? (e.message || 'Gagal mencabut role.');
      }
    }
    setRolesBusy(false);
    const name = rolesTarget.name;
    setRolesTarget(null);
    if (firstError) toast.error(firstError);
    else toast.success(`Peran Platform ${name} berhasil diperbarui. Berlaku segera.`);
    load(page);
  }

  const rowStart = (page - 1) * PAGE_SIZE;

  return (
    <div className="space-y-5">
      {confirmDialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold text-ink">Pengguna</h1>
        </div>
        <button onClick={openCreate} className="btn-primary inline-flex items-center gap-1.5 !py-2 text-[13px] shrink-0">
          <Plus className="h-4 w-4" /> Tambah Administrator
        </button>
      </div>

      <ListFilter
        kinds={filterKinds}
        onApply={applyFilter}
        onRemove={removeFilter}
        onReset={resetFilters}
      />

      <Card>
        <CardTitle>
          {total} pengguna
          {loading && <span className="text-muted font-normal"> — memuat…</span>}
        </CardTitle>
        {items.length === 0 && !loading ? (
          <p className="text-[13px] text-muted mt-2">Tidak ada pengguna yang cocok dengan filter.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-[13px] table-cards">
              <thead>
                <tr className="border-b border-line text-muted">
                  <th className="w-11 py-2 pr-3 text-center font-semibold">No</th>
                  <th className="py-2 pr-3 font-semibold">Pengguna</th>
                  <th className="py-2 pr-3 font-semibold">Peran Platform</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {items.map((u, idx) => (
                  <tr key={u.userId} className="border-b border-line last:border-0">
                    <td data-label="No" className="py-2.5 pr-3 text-center text-muted">{rowStart + idx + 1}</td>
                    <td data-label="Pengguna" className="py-2.5 pr-3">
                      <p className="font-semibold text-ink inline-flex items-center gap-2 flex-wrap">
                        {u.name}
                        {u.isSuperAdmin && <Badge tone="amber">Administrator Pusat</Badge>}
                      </p>
                      <p className="text-[12.5px] text-muted">{u.email}</p>
                    </td>
                    <td data-label="Peran Platform" className="py-2.5 pr-3 text-ink">
                      {u.platformRoles.length > 0 ? u.platformRoles.join(', ') : '—'}
                    </td>
                    <td data-label="Status" className="py-2.5 pr-3">
                      <span className="inline-flex flex-wrap gap-1">
                        <Badge tone={u.userStatus === 'ACTIVE' ? 'green' : 'gray'}>
                          {u.userStatus === 'ACTIVE' ? 'Aktif' : 'Nonaktif'}
                        </Badge>
                      </span>
                    </td>
                    <td data-label="Aksi" className="py-2.5 text-right whitespace-nowrap">
                      <ActionMenu
                        items={[
                          { label: 'Edit pengguna', icon: Pencil, onClick: () => openEdit(u) },
                          { label: 'Atur Peran Platform', icon: KeyRound, onClick: () => openRoles(u) },
                          { divider: true },
                          { label: 'Reset password', icon: KeyRound, onClick: () => { setResetTarget(u); setNewPassword(''); } },
                          { label: u.isSuperAdmin ? 'Cabut Super Admin' : 'Jadikan Super Admin', icon: Crown, hidden: u.isSelf, disabled: busyId === `super-${u.userId}`, onClick: () => toggleSuperAdmin(u) },
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {totalPages > 1 && (
          <div className="mt-4 flex items-center justify-end gap-2 text-[12.5px] text-muted">
            <button disabled={page <= 1} onClick={() => load(page - 1)} className="btn-ghost !py-1.5 text-[12.5px] disabled:opacity-50">‹ Sebelumnya</button>
            <span>Halaman {page} dari {totalPages}</span>
            <button disabled={page >= totalPages} onClick={() => load(page + 1)} className="btn-ghost !py-1.5 text-[12.5px] disabled:opacity-50">Berikutnya ›</button>
          </div>
        )}
      </Card>

      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setResetTarget(null)}>
          <div className="card w-full max-w-md p-5 shadow-pop" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-[15px] font-semibold text-ink">Reset password — {resetTarget.name}</h3>
              <button onClick={() => setResetTarget(null)} className="rounded-btn p-1 text-muted hover:bg-slate-100" aria-label="Tutup">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-[12.5px] text-muted mt-1">
              Password baru berlaku untuk akun {resetTarget.email} di semua kantor dan
              sesi aktif pengguna akan dicabut (pengguna harus login ulang).
            </p>
            <div className="mt-4">
              <label className="text-[12.5px] font-semibold text-ink">Password baru (min. 8 karakter)</label>
              <Input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Masukkan password baru"
                className="mt-1"
                autoFocus
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setResetTarget(null)} className="btn-ghost !py-2 text-[13px]">Batal</button>
              <button onClick={submitReset} disabled={resetBusy} className="btn-primary !py-2 text-[13px] disabled:opacity-50">
                {resetBusy ? 'Menyimpan…' : 'Reset Password'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setShowCreate(false)}>
          <div className="card w-full max-w-lg p-5 shadow-pop max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-[15px] font-semibold text-ink">Tambah Administrator</h3>
              <button onClick={() => setShowCreate(false)} className="rounded-btn p-1 text-muted hover:bg-slate-100" aria-label="Tutup">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-[12.5px] text-muted mt-1">
              Akun baru langsung menjadi Administrator Pusat (akses penuh /admin).
              Bila email sudah memiliki akun WOORK, akun lama dipakai kembali dan
              dipromosikan menjadi Administrator Pusat (password di bawah diabaikan).
              Akun yang belum menjadi anggota kantor mana pun otomatis dijadikan
              anggota WOORK.ID (role Karyawan) agar bisa login.
            </p>
            <div className="mt-4 space-y-3">
              <div>
                <label className="text-[12.5px] font-semibold text-ink">Nama Lengkap *</label>
                <Input value={createName} onChange={(e) => setCreateName(e.target.value)} placeholder="Nama lengkap" className="mt-1" autoFocus />
              </div>
              <div>
                <label className="text-[12.5px] font-semibold text-ink">Email *</label>
                <Input type="email" value={createEmail} onChange={(e) => setCreateEmail(e.target.value)} placeholder="nama@perusahaan.id" className="mt-1" />
              </div>
              <div>
                <label className="text-[12.5px] font-semibold text-ink">Nomor HP</label>
                <Input value={createPhone} inputMode="numeric" onChange={(e) => setCreatePhone(e.target.value.replace(/\D/g, ''))} placeholder="08xxxxxxxxxx (8–15 digit)" className="mt-1" />
              </div>
              <div>
                <label className="text-[12.5px] font-semibold text-ink">Password awal * (min. 8 karakter)</label>
                <Input type="password" value={createPassword} onChange={(e) => setCreatePassword(e.target.value)} placeholder="Password awal untuk akun baru" className="mt-1" />
                <p className="text-[12px] text-muted mt-1">Wajib diisi untuk akun baru. Tidak ada mekanisme paksa ganti password saat login pertama — sampaikan password awal ini ke pengguna lewat jalur aman.</p>
              </div>
              <div>
                <label className="text-[12.5px] font-semibold text-ink">Status</label>
                <select
                  value={createStatus}
                  onChange={(e) => setCreateStatus(e.target.value)}
                  className="mt-1 w-full rounded-btn border border-line bg-white dark:bg-slate-900 px-2 py-2 text-[13px]"
                >
                  <option value="ACTIVE">Aktif</option>
                  <option value="INACTIVE">Nonaktif</option>
                </select>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setShowCreate(false)} className="btn-ghost !py-2 text-[13px]">Batal</button>
              <button onClick={submitCreate} disabled={createBusy} className="btn-primary !py-2 text-[13px] disabled:opacity-50">
                {createBusy ? 'Menyimpan…' : 'Tambah Administrator'}
              </button>
            </div>
          </div>
        </div>
      )}

      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setEditTarget(null)}>
          <div className="card w-full max-w-md p-5 shadow-pop" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-[15px] font-semibold text-ink">Edit pengguna — {editTarget.name}</h3>
              <button onClick={() => setEditTarget(null)} className="rounded-btn p-1 text-muted hover:bg-slate-100" aria-label="Tutup">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-[12.5px] text-muted mt-1">
              Nama, email, dan nomor HP adalah data akun — perubahan berlaku di
              semua kantor tempat {editTarget.email} terdaftar.
            </p>
            <div className="mt-4 space-y-3">
              <div>
                <label className="text-[12.5px] font-semibold text-ink">Nama Lengkap *</label>
                <Input value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Nama lengkap" className="mt-1" autoFocus />
              </div>
              <div>
                <label className="text-[12.5px] font-semibold text-ink">Email *</label>
                <Input type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} placeholder="nama@perusahaan.id" className="mt-1" />
              </div>
              <div>
                <label className="text-[12.5px] font-semibold text-ink">Nomor HP</label>
                <Input value={editPhone} inputMode="numeric" onChange={(e) => setEditPhone(e.target.value.replace(/\D/g, ''))} placeholder="08xxxxxxxxxx (8–15 digit)" className="mt-1" />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setEditTarget(null)} className="btn-ghost !py-2 text-[13px]">Batal</button>
              <button onClick={submitEdit} disabled={editBusy} className="btn-primary !py-2 text-[13px] disabled:opacity-50">
                {editBusy ? 'Menyimpan…' : 'Simpan Perubahan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {rolesTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setRolesTarget(null)}>
          <div className="card w-full max-w-md p-5 shadow-pop max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-[15px] font-semibold text-ink">Peran Platform — {rolesTarget.name}</h3>
              <button onClick={() => setRolesTarget(null)} className="rounded-btn p-1 text-muted hover:bg-slate-100" aria-label="Tutup">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-[12.5px] text-muted mt-1">
              Centang role yang dipegang {rolesTarget.email}. Perubahan berlaku segera.
              {rolesTarget.isSuperAdmin && ' Pengguna ini Administrator Pusat (akses penuh) — role di sini tidak menambah akses.'}
            </p>
            {rolesTarget.userStatus !== 'ACTIVE' && (
              <p className="text-[12.5px] text-amber-600 mt-2">Pengguna tidak aktif — penugasan role akan ditolak sampai akun diaktifkan.</p>
            )}
            <div className="mt-4 space-y-2">
              {rolesLoading ? (
                <p className="text-[13px] text-muted">Memuat daftar role…</p>
              ) : allRoles.length === 0 ? (
                <p className="text-[13px] text-muted">Belum ada role platform. Buat dulu di Admin WOORK.</p>
              ) : (
                allRoles.map((r) => (
                  <label key={r.id} className="flex items-start gap-2.5 rounded-btn border border-line p-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <input
                      type="checkbox"
                      checked={selRoleIds.includes(r.id)}
                      onChange={(e) => setSelRoleIds((prev) => e.target.checked ? [...prev, r.id] : prev.filter((id) => id !== r.id))}
                      className="mt-0.5 h-4 w-4 accent-brand-600"
                    />
                    <span>
                      <span className="block text-[13.5px] font-semibold text-ink">{r.name}</span>
                      {r.description && <span className="block text-[12px] text-muted mt-0.5">{r.description}</span>}
                    </span>
                  </label>
                ))
              )}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setRolesTarget(null)} className="btn-ghost !py-2 text-[13px]">Batal</button>
              <button onClick={submitRoles} disabled={rolesBusy || rolesLoading} className="btn-primary !py-2 text-[13px] disabled:opacity-50">
                {rolesBusy ? 'Menyimpan…' : 'Simpan Peran'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
