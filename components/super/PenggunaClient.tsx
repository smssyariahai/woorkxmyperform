'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardTitle, Badge } from '@/components/ui/primitives';
import { Input } from '@/components/ui/input';
import { Search, KeyRound, UserX, UserCheck, X, Crown, Plus, Pencil, UserCog } from 'lucide-react';
import { ActionMenu } from '@/components/ui/ActionMenu';

/** Satu baris = satu keanggotaan (user di satu kantor). */
interface PenggunaItem {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  phone: string;
  userStatus: string;
  isSuperAdmin: boolean;
  /** Baris ini adalah akun sendiri (tombol super admin disembunyikan). */
  isSelf: boolean;
  status: string;
  roleId: string;
  role: string;
  organizationId: string;
  organization: string;
  jobTitle: string;
  joinedAt: string;
}

interface OrgOpt {
  id: string;
  name: string;
}

interface RoleOpt {
  id: string;
  name: string;
  organizationId: string | null;
}

const PAGE_SIZE = 20;

export function PenggunaClient() {
  const [items, setItems] = useState<PenggunaItem[]>([]);
  const [orgs, setOrgs] = useState<OrgOpt[]>([]);
  const [roles, setRoles] = useState<string[]>([]);
  const [roleOptions, setRoleOptions] = useState<RoleOpt[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState('');
  const [qDebounced, setQDebounced] = useState('');
  const [orgFilter, setOrgFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resetTarget, setResetTarget] = useState<PenggunaItem | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  // Tambah pengguna
  const [showCreate, setShowCreate] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createEmail, setCreateEmail] = useState('');
  const [createPhone, setCreatePhone] = useState('');
  const [createOrg, setCreateOrg] = useState('');
  const [createRoleId, setCreateRoleId] = useState('');
  const [createJobTitle, setCreateJobTitle] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [createStatus, setCreateStatus] = useState('ACTIVE');
  const [createBusy, setCreateBusy] = useState(false);
  // Edit pengguna
  const [editTarget, setEditTarget] = useState<PenggunaItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editJobTitle, setEditJobTitle] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  // Ubah role
  const [roleTarget, setRoleTarget] = useState<PenggunaItem | null>(null);
  const [newRoleId, setNewRoleId] = useState('');
  const [roleBusy, setRoleBusy] = useState(false);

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
        organizationId: orgFilter,
        role: roleFilter,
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
      setOrgs(d.organizations ?? []);
      setRoles(d.roles ?? []);
      setRoleOptions(d.roleOptions ?? []);
    } catch (e: any) {
      toast.error(e.message || 'Gagal memuat pengguna.');
    } finally {
      setLoading(false);
    }
  }, [qDebounced, orgFilter, roleFilter, statusFilter]);

  useEffect(() => { load(1); }, [load]);

  async function toggleActive(u: PenggunaItem) {
    const active = u.status !== 'ACTIVE';
    if (!confirm(`${active ? 'Aktifkan' : 'Nonaktifkan'} ${u.name} (${u.email}) di kantor ${u.organization}?`)) return;
    setBusyId(u.membershipId);
    try {
      const r = await fetch(`/api/super/memberships/${u.membershipId}/deactivate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(active ? 'Pengguna diaktifkan.' : 'Pengguna dinonaktifkan.');
      load(page);
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengubah status pengguna.');
    } finally {
      setBusyId(null);
    }
  }

  async function toggleSuperAdmin(u: PenggunaItem) {
    const makeSuper = !u.isSuperAdmin;
    if (!confirm(
      makeSuper
        ? `Jadikan ${u.name} (${u.email}) sebagai Administrator Pusat? Ia akan mendapat akses penuh ke semua halaman /admin. Sesi aktifnya akan dicabut dan ia harus login ulang lewat pintu admin (/admin).`
        : `Cabut status Administrator Pusat dari ${u.name} (${u.email})? Sesi aktifnya akan dicabut dan ia harus login ulang.`
    )) return;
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
    if (newPassword.length < 8) { toast.error('Password baru minimal 8 karakter.'); return; }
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

  /** Role yang tersedia di satu kantor (role bersifat per-organisasi). */
  function rolesForOrg(organizationId: string) {
    return roleOptions.filter((r) => r.organizationId === organizationId);
  }

  function openCreate() {
    setCreateName('');
    setCreateEmail('');
    setCreatePhone('');
    setCreateOrg('');
    setCreateRoleId('');
    setCreateJobTitle('');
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
    if (phone && (phone.length < 8 || phone.length > 15)) { toast.error('Nomor HP harus 8–15 digit angka.'); return; }
    if (!createOrg) { toast.error('Perusahaan wajib dipilih.'); return; }
    if (!createRoleId) { toast.error('Role wajib dipilih.'); return; }
    if (createPassword.length < 8) { toast.error('Password awal minimal 8 karakter.'); return; }
    setCreateBusy(true);
    try {
      const r = await fetch('/api/super/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name, email, phone: phone || null,
          organizationId: createOrg, roleId: createRoleId,
          jobTitle: createJobTitle.trim() || null,
          password: createPassword, status: createStatus,
        }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(`Pengguna ${name} (${email}) berhasil ditambahkan.`);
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
    setEditJobTitle(u.jobTitle ?? '');
  }

  async function submitEdit() {
    if (!editTarget) return;
    const name = editName.trim();
    const email = editEmail.trim().toLowerCase();
    const phone = editPhone.replace(/\D/g, '');
    if (!name) { toast.error('Nama tidak boleh kosong.'); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast.error('Format email tidak valid.'); return; }
    if (phone && (phone.length < 8 || phone.length > 15)) { toast.error('Nomor HP harus 8–15 digit angka.'); return; }
    setEditBusy(true);
    try {
      const r = await fetch(`/api/super/users/${editTarget.membershipId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name, email, phone: phone || null,
          jobTitle: editJobTitle.trim() || null,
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

  function openRole(u: PenggunaItem) {
    setRoleTarget(u);
    setNewRoleId(u.roleId);
  }

  async function submitRole() {
    if (!roleTarget) return;
    if (!newRoleId) { toast.error('Role baru wajib dipilih.'); return; }
    if (newRoleId === roleTarget.roleId) { toast.error('Role sudah sama dengan role saat ini.'); return; }
    const roleName = rolesForOrg(roleTarget.organizationId).find((r) => r.id === newRoleId)?.name ?? '';
    if (!confirm(`Ubah role ${roleTarget.name} (${roleTarget.email}) di kantor ${roleTarget.organization} dari "${roleTarget.role}" menjadi "${roleName}"?`)) return;
    setRoleBusy(true);
    try {
      const r = await fetch(`/api/super/memberships/${roleTarget.membershipId}/role`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roleId: newRoleId }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(`Role ${roleTarget.name} kini ${j.data?.role ?? roleName}.`);
      setRoleTarget(null);
      load(page);
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengubah role.');
    } finally {
      setRoleBusy(false);
    }
  }

  return (
    <div className="max-w-[1400px] mx-auto space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold text-ink">Pengguna</h1>
          <p className="text-sm text-muted">
            Semua pengguna dari semua kantor. Satu baris = satu pengguna di satu kantor.
            Menonaktifkan hanya menutup akses pengguna di kantor tersebut; nama, email,
            nomor HP dan password yang diubah berlaku untuk akunnya di semua kantor.
            Tombol &ldquo;Jadikan Super Admin&rdquo; memberi pengguna akses penuh Administrator
            Pusat (pengguna harus login ulang lewat pintu admin /admin).
          </p>
        </div>
        <button onClick={openCreate} className="btn-primary inline-flex items-center gap-1.5 !py-2 text-[13px] shrink-0">
          <Plus className="h-4 w-4" /> Tambah Pengguna
        </button>
      </div>

      <Card>
        <div className="flex flex-wrap items-end gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Cari nama / email…"
              className="!pl-9"
            />
          </div>
          <select
            value={orgFilter}
            onChange={(e) => setOrgFilter(e.target.value)}
            className="rounded-btn border border-line bg-white dark:bg-slate-900 px-2 py-2 text-[13px]"
            aria-label="Filter kantor"
          >
            <option value="">Semua kantor</option>
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="rounded-btn border border-line bg-white dark:bg-slate-900 px-2 py-2 text-[13px]"
            aria-label="Filter role"
          >
            <option value="">Semua role</option>
            {roles.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-btn border border-line bg-white dark:bg-slate-900 px-2 py-2 text-[13px]"
            aria-label="Filter status"
          >
            <option value="">Semua status</option>
            <option value="ACTIVE">Aktif</option>
            <option value="INACTIVE">Nonaktif</option>
          </select>
        </div>
      </Card>

      <Card>
        <CardTitle>
          {total} pengguna
          {loading && <span className="text-muted font-normal"> — memuat…</span>}
        </CardTitle>
        {items.length === 0 && !loading ? (
          <p className="text-[13px] text-muted mt-2">Tidak ada pengguna yang cocok dengan filter.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="border-b border-line text-muted">
                  <th className="py-2 pr-3 font-semibold">Pengguna</th>
                  <th className="py-2 pr-3 font-semibold">Kantor</th>
                  <th className="py-2 pr-3 font-semibold">Role</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {items.map((u) => (
                  <tr key={u.membershipId} className="border-b border-line last:border-0">
                    <td className="py-2.5 pr-3">
                      <p className="font-semibold text-ink inline-flex items-center gap-2 flex-wrap">
                        {u.name}
                        {u.isSuperAdmin && <Badge tone="amber">Administrator Pusat</Badge>}
                      </p>
                      <p className="text-[12.5px] text-muted">{u.email}</p>
                    </td>
                    <td className="py-2.5 pr-3 text-ink">{u.organization}</td>
                    <td className="py-2.5 pr-3 text-ink">{u.role}</td>
                    <td className="py-2.5 pr-3">
                      <span className="inline-flex flex-wrap gap-1">
                        <Badge tone={u.status === 'ACTIVE' ? 'green' : 'gray'}>
                          {u.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif'}
                        </Badge>
                        {u.userStatus !== 'ACTIVE' && <Badge tone="red">Akun nonaktif</Badge>}
                      </span>
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      <ActionMenu
                        items={[
                          { label: 'Edit pengguna', icon: Pencil, onClick: () => openEdit(u) },
                          { label: 'Ubah role', icon: UserCog, hidden: u.isSelf, onClick: () => openRole(u) },
                          { divider: true },
                          { label: u.status === 'ACTIVE' ? 'Nonaktifkan' : 'Aktifkan', icon: u.status === 'ACTIVE' ? UserX : UserCheck, disabled: busyId === u.membershipId, onClick: () => toggleActive(u) },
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
              <h3 className="text-[15px] font-semibold text-ink">Tambah Pengguna</h3>
              <button onClick={() => setShowCreate(false)} className="rounded-btn p-1 text-muted hover:bg-slate-100" aria-label="Tutup">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-[12.5px] text-muted mt-1">
              Pengguna baru didaftarkan ke satu kantor dengan role di kantor itu.
              Bila email sudah memiliki akun WOORK, akun lama dipakai kembali
              (tidak dibuat akun ganda) dan password di bawah diabaikan.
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
                <label className="text-[12.5px] font-semibold text-ink">Perusahaan *</label>
                <select
                  value={createOrg}
                  onChange={(e) => { setCreateOrg(e.target.value); setCreateRoleId(''); }}
                  className="mt-1 w-full rounded-btn border border-line bg-white dark:bg-slate-900 px-2 py-2 text-[13px]"
                >
                  <option value="">Pilih perusahaan</option>
                  {orgs.map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[12.5px] font-semibold text-ink">Role *</label>
                <select
                  value={createRoleId}
                  onChange={(e) => setCreateRoleId(e.target.value)}
                  disabled={!createOrg}
                  className="mt-1 w-full rounded-btn border border-line bg-white dark:bg-slate-900 px-2 py-2 text-[13px] disabled:opacity-50"
                >
                  <option value="">{!createOrg ? 'Pilih perusahaan dulu' : rolesForOrg(createOrg).length === 0 ? 'Tidak ada role di kantor ini' : 'Pilih role'}</option>
                  {rolesForOrg(createOrg).map((r) => (
                    <option key={r.id} value={r.id}>{r.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[12.5px] font-semibold text-ink">Jabatan</label>
                <Input value={createJobTitle} onChange={(e) => setCreateJobTitle(e.target.value)} placeholder="cth. Staff Operasional" className="mt-1" />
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
                {createBusy ? 'Menyimpan…' : 'Tambah Pengguna'}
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
              semua kantor tempat {editTarget.email} terdaftar. Jabatan hanya
              berlaku di kantor {editTarget.organization}.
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
              <div>
                <label className="text-[12.5px] font-semibold text-ink">Jabatan</label>
                <Input value={editJobTitle} onChange={(e) => setEditJobTitle(e.target.value)} placeholder="cth. Staff Operasional" className="mt-1" />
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

      {roleTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setRoleTarget(null)}>
          <div className="card w-full max-w-md p-5 shadow-pop" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-[15px] font-semibold text-ink">Ubah role — {roleTarget.name}</h3>
              <button onClick={() => setRoleTarget(null)} className="rounded-btn p-1 text-muted hover:bg-slate-100" aria-label="Tutup">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-[12.5px] text-muted mt-1">
              Role {roleTarget.email} di kantor {roleTarget.organization}.
              Role saat ini: <span className="font-semibold text-ink">{roleTarget.role}</span>.
              Perubahan langsung berlaku untuk akses pengguna di kantor ini.
            </p>
            <div className="mt-4">
              <label className="text-[12.5px] font-semibold text-ink">Role baru *</label>
              <select
                value={newRoleId}
                onChange={(e) => setNewRoleId(e.target.value)}
                className="mt-1 w-full rounded-btn border border-line bg-white dark:bg-slate-900 px-2 py-2 text-[13px]"
              >
                {rolesForOrg(roleTarget.organizationId).map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
              {rolesForOrg(roleTarget.organizationId).length === 0 && (
                <p className="text-[12px] text-muted mt-1">Tidak ada role di kantor ini.</p>
              )}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setRoleTarget(null)} className="btn-ghost !py-2 text-[13px]">Batal</button>
              <button onClick={submitRole} disabled={roleBusy} className="btn-primary !py-2 text-[13px] disabled:opacity-50">
                {roleBusy ? 'Menyimpan…' : 'Ubah Role'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
