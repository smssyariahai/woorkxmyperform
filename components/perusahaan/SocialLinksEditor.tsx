// Editor daftar akun media sosial perusahaan — komponen bersama
// (Fase 7 tambahan 2). Dipakai CompanyInfoTab (/perusahaan + wizard
// publik), RegistrationForm (/register), dan OfficeWizard (Jalur A).
// Satu sumber tampilan + perilaku supaya ketiga permukaan konsisten.
//
// Nilai: SocialLink[] ({ platform, url }). Platform dipilih dari 4 yang
// dikenal (Instagram, Facebook, TikTok, X) atau "Lainnya" (nama bebas).
// Validasi format URL dilakukan saat simpan (validateCompanyInfo /
// server); editor hanya menjaga struktur baris tetap benar.
'use client';

import { Field, Input } from '@/components/ui/input';
import {
  MAX_SOCIAL_LINKS,
  SOCIAL_PLATFORMS,
  type SocialLink,
} from '@/lib/perusahaan/company-fields';

const OTHER_VALUE = '__LAINNYA__';

function isKnownPlatform(platform: string): boolean {
  return (SOCIAL_PLATFORMS as readonly string[]).includes(platform);
}

export function SocialLinksEditor({
  value,
  onChange,
  disabled,
  error,
}: {
  value: SocialLink[];
  onChange: (v: SocialLink[]) => void;
  disabled?: boolean;
  error?: string;
}) {
  const links = value ?? [];

  function setLink(index: number, patch: Partial<SocialLink>) {
    onChange(links.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }

  function removeLink(index: number) {
    onChange(links.filter((_, i) => i !== index));
  }

  function addLink() {
    if (links.length >= MAX_SOCIAL_LINKS) return;
    onChange([...links, { platform: 'Instagram', url: '' }]);
  }

  return (
    <Field label="Akun Media Sosial Perusahaan" optional error={error}>
      {links.length === 0 && (
        <p className="text-[12px] text-muted">
          Opsional — tambahkan akun media sosial resmi perusahaan bila ada.
        </p>
      )}
      <div className="space-y-3">
        {links.map((link, i) => {
          const isOther = !isKnownPlatform(link.platform);
          return (
            <div key={i} className="grid gap-2 sm:grid-cols-[180px_1fr_auto] sm:items-start">
              <div className="space-y-2">
                <select
                  className="input"
                  value={isOther ? OTHER_VALUE : link.platform}
                  onChange={(e) => {
                    const v = e.target.value;
                    setLink(i, { platform: v === OTHER_VALUE ? '' : v });
                  }}
                  disabled={disabled}
                  aria-label="Platform media sosial"
                >
                  {SOCIAL_PLATFORMS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                  <option value={OTHER_VALUE}>Lainnya</option>
                </select>
                {isOther && (
                  <Input
                    value={link.platform}
                    onChange={(e) => setLink(i, { platform: e.target.value })}
                    placeholder="Nama platform"
                    disabled={disabled}
                    maxLength={50}
                    aria-label="Nama platform lainnya"
                  />
                )}
              </div>
              <Input
                value={link.url}
                onChange={(e) => setLink(i, { url: e.target.value })}
                placeholder="https://instagram.com/perusahaan"
                disabled={disabled}
                inputMode="url"
                maxLength={500}
                aria-label="URL media sosial"
              />
              <button
                type="button"
                className="btn-ghost !py-2 !px-3 text-[13px] text-danger"
                onClick={() => removeLink(i)}
                disabled={disabled}
              >
                Hapus
              </button>
            </div>
          );
        })}
      </div>
      {links.length < MAX_SOCIAL_LINKS && (
        <button
          type="button"
          className="btn-secondary mt-3 !py-2 !px-3 text-[13px]"
          onClick={addLink}
          disabled={disabled}
        >
          + Tambah media sosial
        </button>
      )}
    </Field>
  );
}
