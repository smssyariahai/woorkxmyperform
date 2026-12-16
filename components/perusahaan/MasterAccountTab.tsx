'use client';

// Tab Akun Master — CONTROLLED (Fase 2 Company Management 2.1, Q4):
// komponen ini HANYA merender field + memanggil onChange; tombol Simpan/
// Batal dikelola parent (PerusahaanClient) lewat props `actions` —
// supaya bisa dipakai ulang wizard publik 5 tab (Fase 6).
// Ubah Password adalah aksi mandiri (bukan Simpan tab) dan dipisah ke
// `ChangePasswordCard`, dirender parent di bawah tab.

import { useMemo, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Field, Input, PasswordInput } from '@/components/ui/input';
import { SmartAutocomplete } from '@/components/ui/SmartAutocomplete';
import { POSITIONS, POSITION_OTHER, isValidPhone } from '@/lib/perusahaan/constants';
import { positionOptionsFromConstants } from '@/lib/perusahaan/master-data';
import { apiJson, type MasterAccount } from './PerusahaanClient';

/** Nilai form Akun Master (controlled). */
export interface MasterAccountValue {
  name: string;
  position: string;
  customPosition: string;
  phone: string;
}

function initialPosition(jobTitle: string | null): { position: string; custom: string } {
  if (!jobTitle) return { position: '', custom: '' };
  if ((POSITIONS as readonly string[]).includes(jobTitle) && jobTitle !== POSITION_OTHER) {
    return { position: jobTitle, custom: '' };
  }
  if (jobTitle === POSITION_OTHER) return { position: POSITION_OTHER, custom: '' };
  return { position: POSITION_OTHER, custom: jobTitle };
}

export function masterAccountFromAccount(a: MasterAccount | null): MasterAccountValue {
  const i = initialPosition(a?.jobTitle ?? null);
  return {
    name: a?.name ?? '',
    position: i.position,
    customPosition: i.custom,
    phone: a?.phone ?? '',
  };
}

export function validateMasterAccount(v: MasterAccountValue): string | null {
  if (!v.name.trim() || v.name.trim().length < 2) return 'Nama lengkap minimal 2 karakter.';
  if (!v.position) return 'Posisi jabatan wajib dipilih.';
  if (v.position === POSITION_OTHER && v.customPosition.trim().length < 2)
    return 'Nama jabatan wajib diisi bila memilih Lainnya.';
  if (!isValidPhone(v.phone)) return 'Nomor HP PIC tidak valid. Contoh: +6281234567890.';
  return null;
}

export function masterAccountPayload(v: MasterAccountValue) {
  return {
    name: v.name.trim(),
    position: v.position,
    customPosition: v.position === POSITION_OTHER ? v.customPosition.trim() : null,
    phone: v.phone.trim(),
  };
}

export function MasterAccountTab({
  masterAccount,
  value,
  onChange,
  canManage,
  actions,
  emailField,
}: {
  masterAccount: MasterAccount | null;
  value: MasterAccountValue;
  onChange: (v: MasterAccountValue) => void;
  canManage: boolean;
  /** Tombol aksi (dikelola parent). */
  actions?: ReactNode;
  /**
   * Fase 6: ganti field email read-only dengan field lain (wizard publik —
   * email login justru diisi di sini). Tanpa prop ini, perilaku lama
   * (/perusahaan: email read-only) tetap.
   */
  emailField?: ReactNode;
}) {
  const positionOptions = useMemo(() => positionOptionsFromConstants(), []);
  const patch = (p: Partial<MasterAccountValue>) => onChange({ ...value, ...p });

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="card p-4 sm:p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-ink">Informasi Akun Master</h2>
          <p className="mt-0.5 text-sm text-muted">
            Akun utama yang bertanggung jawab atas pengelolaan perusahaan di WOORK.
          </p>
        </div>

        <Field label="Nama Lengkap *">
          <Input
            value={value.name}
            onChange={(e) => patch({ name: e.target.value })}
            placeholder="Nama lengkap akun master"
            disabled={!canManage}
            maxLength={200}
          />
        </Field>

        <Field label="Posisi Jabatan *">
          <SmartAutocomplete
            options={positionOptions}
            value={value.position}
            onChange={(v) => patch({ position: v })}
            placeholder="— Pilih posisi jabatan —"
            searchPlaceholder="Ketik untuk mencari jabatan…"
            disabled={!canManage}
            aria-label="Posisi jabatan"
          />
        </Field>

        {value.position === POSITION_OTHER && (
          <Field label="Nama Jabatan *">
            <Input
              value={value.customPosition}
              onChange={(e) => patch({ customPosition: e.target.value })}
              placeholder="Tulis nama jabatan"
              disabled={!canManage}
              maxLength={100}
            />
          </Field>
        )}

        {emailField ?? (
          <Field label="Email">
            <Input value={masterAccount?.email ?? ''} readOnly disabled />
            <p className="mt-1 text-[12px] text-muted">
              Email login — perubahan email mengikuti mekanisme verifikasi email dan tidak dapat
              diubah dari halaman ini.
            </p>
          </Field>
        )}

        <Field label="Nomor HP Project Manager / PIC *">
          <Input
            value={value.phone}
            onChange={(e) => patch({ phone: e.target.value })}
            placeholder="+6281234567890"
            disabled={!canManage}
            inputMode="tel"
          />
          <p className="mt-1 text-[12px] text-muted">
            Kontak utama untuk komunikasi terkait pengelolaan perusahaan.
          </p>
        </Field>

        {actions}
      </div>
    </div>
  );
}

/** Ubah password — memakai alur yang sudah ada (PUT /api/settings scope=password). */
export function ChangePasswordCard() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  async function changePassword() {
    if (!currentPassword) {
      toast.error('Password saat ini wajib diisi.');
      return;
    }
    if (newPassword.length < 10) {
      toast.error('Password baru minimal 10 karakter.');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('Konfirmasi password baru tidak cocok.');
      return;
    }
    setSavingPassword(true);
    try {
      await apiJson('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: 'password',
          currentPassword,
          newPassword,
        }),
      });
      toast.success('Password berhasil diubah.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal mengubah password.');
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <div className="card p-4 sm:p-6 space-y-4">
      <div>
        <h2 className="text-base font-semibold text-ink">Ubah Password</h2>
        <p className="mt-0.5 text-sm text-muted">
          Password tidak pernah ditampilkan. Masukkan password saat ini untuk menggantinya.
        </p>
      </div>
      <Field label="Password Saat Ini">
        <PasswordInput
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          placeholder="Password saat ini"
          autoComplete="current-password"
        />
      </Field>
      <Field label="Password Baru">
        <PasswordInput
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          placeholder="Minimal 8 karakter"
          autoComplete="new-password"
        />
      </Field>
      <Field label="Konfirmasi Password Baru">
        <PasswordInput
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          placeholder="Ulangi password baru"
          autoComplete="new-password"
        />
      </Field>
      <div>
        <button
          type="button"
          className="btn-primary"
          onClick={changePassword}
          disabled={savingPassword}
        >
          {savingPassword ? 'Mengubah…' : 'Ubah Password'}
        </button>
      </div>
    </div>
  );
}
