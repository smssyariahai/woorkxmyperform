// Website Builder 2.0 (Fase 1) — konfigurasi Puck bersama.
//
// SATU konfigurasi dipakai oleh editor (<Puck>), preview, dan renderer
// publik (<Render>) — jadi yang dilihat di editor = yang terbit.
// Widget awal: Header, Hero, Heading, Text, Image, Button, Divider,
// Spacer, Columns, FeatureCards, CTA, ContactInfo, Vacancies, Footer —
// cukup untuk mereproduksi situs /o/ hari ini.
//
// Keamanan: TIDAK ADA dangerouslySetInnerHTML di config ini. Teks kaya
// (widget Text) disimpan sebagai JSON Tiptap dan dirender lewat
// `renderTiptapJson`. Link hanya mengizinkan http(s)/mailto/anchor.
'use client';

import type { Config } from '@measured/puck';
import {
  Building2, Users, Briefcase, MapPin, Star, Phone, Mail, Globe,
  ArrowRight, Menu, Banknote,
} from 'lucide-react';
import { TiptapField } from './tiptap-field';
import { renderTiptapJson, emptyTiptapDoc } from './tiptap-render';
import { safeHref } from '@/lib/safe-href'; // K-23

const ICONS: Record<string, typeof Building2> = {
  building: Building2,
  users: Users,
  briefcase: Briefcase,
  pin: MapPin,
  star: Star,
};

const ALIGN: Record<string, string> = {
  left: 'text-left',
  center: 'text-center',
};

function LogoBadge({ name, logoUrl, size }: { name: string; logoUrl?: string; size?: 'md' | 'lg' }) {
  const cls = size === 'lg'
    ? 'h-20 w-20 sm:h-24 sm:w-24 text-3xl rounded-2xl'
    : 'h-10 w-10 text-[17px] rounded-xl';
  if (logoUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={logoUrl} alt={`Logo ${name}`} className={`${cls} object-contain bg-white shadow-md`} />;
  }
  return (
    <span className={`${cls} flex items-center justify-center bg-brand-900 text-white font-extrabold shadow-md`}>
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

export const websiteConfig: Config = {
  root: {
    fields: {
      title: { type: 'text', label: 'Judul situs' },
    },
    render: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  },
  components: {
    Header: {
      label: 'Header',
      fields: {
        siteName: { type: 'text', label: 'Nama kantor' },
        logoUrl: { type: 'text', label: 'URL logo (kosong = huruf awal)' },
        navLinks: {
          type: 'array',
          label: 'Menu navigasi',
          arrayFields: {
            label: { type: 'text', label: 'Label' },
            href: { type: 'text', label: 'Tautan (mis. #tentang)' },
          },
          getItemSummary: (item: { label?: string }) => item.label || 'Menu',
        },
        ctaLabel: { type: 'text', label: 'Label tombol CTA' },
        ctaHref: { type: 'text', label: 'Tautan tombol CTA' },
      },
      defaultProps: {
        siteName: 'Nama Kantor',
        logoUrl: '',
        navLinks: [
          { label: 'Tentang', href: '#tentang' },
          { label: 'Lowongan', href: '#lowongan' },
          { label: 'Kontak', href: '#kontak' },
        ],
        ctaLabel: 'Lamar Sekarang',
        ctaHref: '#lowongan',
      },
      render: ({ siteName, logoUrl, navLinks, ctaLabel, ctaHref }) => (
        <header className="sticky top-0 z-50 border-b border-line bg-white/95 dark:bg-slate-900/95 backdrop-blur">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
            <a href="." className="flex items-center gap-2.5 min-w-0">
              <LogoBadge name={siteName || 'K'} logoUrl={logoUrl} />
              <span className="text-[16px] sm:text-[17px] font-extrabold text-ink tracking-tight truncate">{siteName}</span>
            </a>
            <nav className="hidden md:flex items-center gap-7 text-[14px] font-medium text-muted">
              {(navLinks as { label: string; href: string }[]).map((n, i) => (
                <a key={i} href={safeHref(n.href)} className="hover:text-ink transition-colors">{n.label}</a>
              ))}
              {ctaLabel && <a href={safeHref(ctaHref, '#lowongan')} className="btn-primary !py-2 !px-4 !text-[13px]">{ctaLabel}</a>}
            </nav>
            <details className="md:hidden relative">
              <summary className="list-none cursor-pointer p-2 -mr-2 text-ink" aria-label="Menu">
                <Menu className="h-6 w-6" />
              </summary>
              <nav className="absolute right-0 top-12 w-52 card !p-2 shadow-pop flex flex-col">
                {(navLinks as { label: string; href: string }[]).map((n, i) => (
                  <a key={i} href={safeHref(n.href)} className="px-4 py-2.5 rounded-lg text-[14px] font-medium text-ink hover:bg-slate-100 dark:hover:bg-slate-800">{n.label}</a>
                ))}
                {ctaLabel && <a href={safeHref(ctaHref, '#lowongan')} className="btn-primary !py-2.5 !text-[13.5px] mt-1 mx-1">{ctaLabel}</a>}
              </nav>
            </details>
          </div>
        </header>
      ),
    },
    Hero: {
      label: 'Hero Banner',
      fields: {
        industry: { type: 'text', label: 'Industri / kategori' },
        title: { type: 'text', label: 'Judul' },
        subtitle: { type: 'textarea', label: 'Subjudul' },
        logoUrl: { type: 'text', label: 'URL logo' },
        coverUrl: { type: 'text', label: 'URL gambar sampul (kosong = gradien)' },
        ctaPrimaryLabel: { type: 'text', label: 'Label tombol utama' },
        ctaPrimaryHref: { type: 'text', label: 'Tautan tombol utama' },
        ctaSecondaryLabel: { type: 'text', label: 'Label tombol kedua' },
        ctaSecondaryHref: { type: 'text', label: 'Tautan tombol kedua' },
      },
      defaultProps: {
        industry: '',
        title: 'Nama Kantor',
        subtitle: 'Bergabunglah dengan tim kami.',
        logoUrl: '',
        coverUrl: '',
        ctaPrimaryLabel: 'Lihat Lowongan',
        ctaPrimaryHref: '#lowongan',
        ctaSecondaryLabel: 'Hubungi Kami',
        ctaSecondaryHref: '#kontak',
      },
      render: ({ industry, title, subtitle, logoUrl, coverUrl, ctaPrimaryLabel, ctaPrimaryHref, ctaSecondaryLabel, ctaSecondaryHref }) => (
        <section className="relative overflow-hidden">
          {coverUrl ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={coverUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
              <div className="absolute inset-0 bg-slate-950/60" />
            </>
          ) : (
            <>
              <div className="absolute inset-0 bg-gradient-to-br from-brand-900 via-brand-800 to-slate-950" />
              <div className="absolute inset-0 opacity-20 bg-[radial-gradient(circle_at_30%_20%,white,transparent_55%)]" />
            </>
          )}
          <div className="relative max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-24 md:py-28">
            <div className="max-w-3xl">
              <div className="flex items-center gap-4">
                <LogoBadge name={title || 'K'} logoUrl={logoUrl} size="lg" />
                <div>
                  {industry && <p className="text-[12.5px] sm:text-[13px] font-semibold uppercase tracking-[0.14em] text-white/70">{industry}</p>}
                  <h1 className="text-3xl sm:text-4xl md:text-5xl font-extrabold text-white tracking-tight leading-tight">{title}</h1>
                </div>
              </div>
              {subtitle && <p className="mt-5 text-[15px] sm:text-lg text-white/85 leading-relaxed">{subtitle}</p>}
              <div className="mt-8 flex flex-col sm:flex-row gap-3">
                {ctaPrimaryLabel && (
                  <a href={safeHref(ctaPrimaryHref, '#lowongan')} className="btn-primary !bg-white !text-brand-900 hover:!bg-white/90 !border-0 !py-3 !px-7 text-[14.5px] inline-flex justify-center">
                    {ctaPrimaryLabel} <ArrowRight className="h-4 w-4" />
                  </a>
                )}
                {ctaSecondaryLabel && (
                  <a href={safeHref(ctaSecondaryHref, '#kontak')} className="!py-3 !px-7 text-[14.5px] rounded-btn border border-white/40 text-white font-semibold hover:bg-white/10 transition-colors inline-flex justify-center">
                    {ctaSecondaryLabel}
                  </a>
                )}
              </div>
            </div>
          </div>
          <svg className="relative block w-full h-10 sm:h-14 text-canvas" viewBox="0 0 1440 56" preserveAspectRatio="none" fill="currentColor">
            <path d="M0,32 C240,56 480,0 720,16 C960,32 1200,48 1440,24 L1440,56 L0,56 Z" />
          </svg>
        </section>
      ),
    },
    Heading: {
      label: 'Judul (Heading)',
      fields: {
        eyebrow: { type: 'text', label: 'Label kecil di atas judul' },
        text: { type: 'text', label: 'Judul', contentEditable: true },
        level: {
          type: 'select',
          label: 'Ukuran',
          options: [
            { label: 'Besar (H1)', value: 'h1' },
            { label: 'Sedang (H2)', value: 'h2' },
            { label: 'Kecil (H3)', value: 'h3' },
          ],
        },
        align: {
          type: 'select',
          label: 'Perataan',
          options: [
            { label: 'Kiri', value: 'left' },
            { label: 'Tengah', value: 'center' },
          ],
        },
      },
      defaultProps: { eyebrow: '', text: 'Judul Bagian', level: 'h2', align: 'left' },
      render: ({ eyebrow, text, level, align }) => (
        <div className={ALIGN[align as string] ?? 'text-left'}>
          {eyebrow && <p className="text-[12.5px] font-bold uppercase tracking-[0.14em] text-brand">{eyebrow}</p>}
          {level === 'h1' && <h1 className="mt-2 text-3xl sm:text-4xl font-extrabold text-ink tracking-tight">{text}</h1>}
          {level === 'h3' && <h3 className="mt-2 text-xl font-bold text-ink">{text}</h3>}
          {(!level || level === 'h2') && <h2 className="mt-2 text-2xl sm:text-3xl font-extrabold text-ink tracking-tight">{text}</h2>}
        </div>
      ),
    },
    Text: {
      label: 'Teks (Rich Text)',
      fields: {
        content: {
          type: 'custom',
          label: 'Isi teks',
          render: TiptapField,
        },
        align: {
          type: 'select',
          label: 'Perataan',
          options: [
            { label: 'Kiri', value: 'left' },
            { label: 'Tengah', value: 'center' },
          ],
        },
      },
      defaultProps: { content: emptyTiptapDoc(), align: 'left' },
      render: ({ content, align }) => (
        <div className={`text-[14.5px] sm:text-[15.5px] text-ink/85 ${ALIGN[align as string] ?? 'text-left'}`}>
          {renderTiptapJson(content)}
        </div>
      ),
    },
    Image: {
      label: 'Gambar',
      fields: {
        src: { type: 'text', label: 'URL gambar' },
        alt: { type: 'text', label: 'Teks alternatif (alt)' },
        caption: { type: 'text', label: 'Keterangan gambar' },
        align: {
          type: 'select',
          label: 'Perataan',
          options: [
            { label: 'Kiri', value: 'left' },
            { label: 'Tengah', value: 'center' },
            { label: 'Penuh', value: 'full' },
          ],
        },
      },
      defaultProps: { src: '', alt: '', caption: '', align: 'center' },
      render: ({ src, alt, caption, align }) => {
        if (!src) return <div className="rounded-xl border border-dashed border-line p-8 text-center text-[13px] text-muted">Gambar belum diatur — isi URL gambar di panel properti.</div>;
        return (
          <figure className={align === 'center' ? 'mx-auto max-w-3xl' : align === 'full' ? 'w-full' : 'max-w-3xl'}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={alt || ''} className="w-full rounded-xl object-cover" />
            {caption && <figcaption className="mt-2 text-center text-[12.5px] text-muted">{caption}</figcaption>}
          </figure>
        );
      },
    },
    Button: {
      label: 'Tombol (Button)',
      fields: {
        label: { type: 'text', label: 'Label tombol' },
        href: { type: 'text', label: 'Tautan' },
        variant: {
          type: 'select',
          label: 'Gaya',
          options: [
            { label: 'Utama (biru gelap)', value: 'primary' },
            { label: 'Garis tepi', value: 'outline' },
            { label: 'Putih', value: 'white' },
          ],
        },
        align: {
          type: 'select',
          label: 'Perataan',
          options: [
            { label: 'Kiri', value: 'left' },
            { label: 'Tengah', value: 'center' },
          ],
        },
      },
      defaultProps: { label: 'Klik di sini', href: '#', variant: 'primary', align: 'left' },
      render: ({ label, href, variant, align }) => (
        <div className={ALIGN[align as string] ?? 'text-left'}>
          <a
            href={safeHref(href)}
            className={
              variant === 'outline'
                ? 'inline-flex items-center gap-2 rounded-btn border border-line px-5 py-2.5 text-[14px] font-semibold text-ink hover:bg-slate-50'
                : variant === 'white'
                  ? 'inline-flex items-center gap-2 rounded-btn bg-white px-5 py-2.5 text-[14px] font-semibold text-brand-900 hover:bg-white/90'
                  : 'btn-primary !px-5 !py-2.5 !text-[14px] inline-flex items-center gap-2'
            }
          >
            {label} <ArrowRight className="h-4 w-4" />
          </a>
        </div>
      ),
    },
    Divider: {
      label: 'Pembatas (Divider)',
      fields: {
        style: {
          type: 'select',
          label: 'Gaya garis',
          options: [
            { label: 'Garis penuh', value: 'solid' },
            { label: 'Garis putus-putus', value: 'dashed' },
          ],
        },
      },
      defaultProps: { style: 'solid' },
      render: ({ style }) => <hr className={style === 'dashed' ? 'border-t border-dashed border-line' : 'border-t border-line'} />,
    },
    Spacer: {
      label: 'Jarak (Spacer)',
      fields: {
        height: { type: 'number', label: 'Tinggi (px)', min: 8, max: 160 },
      },
      defaultProps: { height: 32 },
      render: ({ height }) => <div style={{ height: `${Number(height) || 32}px` }} aria-hidden="true" />,
    },
    Columns: {
      label: 'Kolom (2 kolom)',
      fields: {
        left: { type: 'slot', label: 'Kolom kiri' },
        right: { type: 'slot', label: 'Kolom kanan' },
        ratio: {
          type: 'select',
          label: 'Lebar kolom',
          options: [
            { label: 'Sama besar', value: 'equal' },
            { label: 'Kiri lebih lebar', value: 'wide-left' },
            { label: 'Kanan lebih lebar', value: 'wide-right' },
          ],
        },
      },
      defaultProps: { ratio: 'wide-left' },
      render: ({ puck, ratio }) => (
        <section id="tentang" className="max-w-6xl mx-auto px-4 sm:px-6 py-10 sm:py-14 scroll-mt-20">
          <div className={`grid gap-6 md:gap-10 items-start ${ratio === 'equal' ? 'md:grid-cols-2' : 'md:grid-cols-3'}`}>
            <div className={ratio === 'wide-left' ? 'md:col-span-2' : ''}>{puck.renderDropZone({ zone: 'left' })}</div>
            <div className={ratio === 'wide-right' ? 'md:col-span-2' : ''}>{puck.renderDropZone({ zone: 'right' })}</div>
          </div>
        </section>
      ),
    },
    FeatureCards: {
      label: 'Kartu Fitur / Statistik',
      fields: {
        eyebrow: { type: 'text', label: 'Label kecil' },
        title: { type: 'text', label: 'Judul' },
        subtitle: { type: 'textarea', label: 'Subjudul' },
        items: {
          type: 'array',
          label: 'Kartu',
          arrayFields: {
            icon: {
              type: 'select',
              label: 'Ikon',
              options: [
                { label: 'Gedung', value: 'building' },
                { label: 'Tim', value: 'users' },
                { label: 'Tas kerja', value: 'briefcase' },
                { label: 'Lokasi', value: 'pin' },
                { label: 'Bintang', value: 'star' },
              ],
            },
            title: { type: 'text', label: 'Nilai / judul' },
            text: { type: 'text', label: 'Keterangan' },
          },
          getItemSummary: (item: { title?: string }) => item.title || 'Kartu',
        },
      },
      defaultProps: {
        eyebrow: '',
        title: 'Statistik',
        subtitle: '',
        items: [
          { icon: 'building', title: '—', text: 'Industri' },
          { icon: 'users', title: '—', text: 'Tim' },
        ],
      },
      render: ({ eyebrow, title, subtitle, items }) => (
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-6 sm:pt-8">
          {(eyebrow || title) && (
            <div className="mb-5">
              {eyebrow && <p className="text-[12.5px] font-bold uppercase tracking-[0.14em] text-brand">{eyebrow}</p>}
              {title && <h2 className="mt-2 text-2xl sm:text-3xl font-extrabold text-ink tracking-tight">{title}</h2>}
              {subtitle && <p className="mt-2 text-[14px] text-muted max-w-2xl">{subtitle}</p>}
            </div>
          )}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            {(items as { icon: string; title: string; text: string }[]).map((s, i) => {
              const Icon = ICONS[s.icon] ?? Star;
              return (
                <div key={i} className="card !p-4 sm:!p-6 text-center">
                  <Icon className="h-5 w-5 sm:h-6 sm:w-6 mx-auto text-brand" />
                  <p className="mt-2 text-[14px] sm:text-[16px] font-bold text-ink truncate">{s.title}</p>
                  <p className="text-[11.5px] sm:text-[12.5px] text-muted">{s.text}</p>
                </div>
              );
            })}
          </div>
        </section>
      ),
    },
    CTA: {
      label: 'Ajakan (CTA Banner)',
      fields: {
        title: { type: 'text', label: 'Judul' },
        text: { type: 'textarea', label: 'Teks' },
        primaryLabel: { type: 'text', label: 'Label tombol utama' },
        primaryHref: { type: 'text', label: 'Tautan tombol utama' },
        secondaryLabel: { type: 'text', label: 'Label tombol kedua' },
        secondaryHref: { type: 'text', label: 'Tautan tombol kedua' },
      },
      defaultProps: {
        title: 'Tertarik bergabung dengan kami?',
        text: 'Jelajahi lowongan dan kirim lamaran Anda.',
        primaryLabel: 'Lihat Lowongan',
        primaryHref: '#lowongan',
        secondaryLabel: '',
        secondaryHref: '',
      },
      render: ({ title, text, primaryLabel, primaryHref, secondaryLabel, secondaryHref }) => (
        <section id="kontak" className="max-w-6xl mx-auto px-4 sm:px-6 py-10 sm:py-14 scroll-mt-16">
          <div className="relative overflow-hidden rounded-2xl">
            <div className="absolute inset-0 bg-gradient-to-br from-brand-900 via-brand-800 to-slate-950" />
            <div className="absolute inset-0 opacity-20 bg-[radial-gradient(circle_at_70%_30%,white,transparent_55%)]" />
            <div className="relative px-6 py-12 sm:px-12 sm:py-16 text-center">
              <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">{title}</h2>
              {text && <p className="mt-3 text-[14.5px] sm:text-[16px] text-white/80 max-w-xl mx-auto">{text}</p>}
              <div className="mt-7 flex flex-col sm:flex-row justify-center gap-3">
                {primaryLabel && (
                  <a href={safeHref(primaryHref, '#lowongan')} className="btn-primary !bg-white !text-brand-900 hover:!bg-white/90 !border-0 !py-3 !px-7 text-[14.5px] inline-flex justify-center">
                    {primaryLabel} <ArrowRight className="h-4 w-4" />
                  </a>
                )}
                {secondaryLabel && (
                  <a href={safeHref(secondaryHref, '#kontak')} className="!py-3 !px-7 text-[14.5px] rounded-btn border border-white/40 text-white font-semibold hover:bg-white/10 transition-colors inline-flex justify-center items-center gap-2">
                    {secondaryLabel}
                  </a>
                )}
              </div>
            </div>
          </div>
        </section>
      ),
    },
    ContactInfo: {
      label: 'Info Kontak Kantor',
      fields: {
        title: { type: 'text', label: 'Judul kartu' },
        address: { type: 'textarea', label: 'Alamat' },
        phone: { type: 'text', label: 'Telepon / WhatsApp' },
        email: { type: 'text', label: 'Email' },
        website: { type: 'text', label: 'Website' },
      },
      defaultProps: { title: 'Informasi Kantor', address: '', phone: '', email: '', website: '' },
      render: ({ title, address, phone, email, website }) => (
        <div className="card !p-5 sm:!p-6">
          <h3 className="font-bold text-ink text-[15px]">{title}</h3>
          <dl className="mt-4 space-y-3.5 text-[13.5px]">
            {address && (
              <div className="flex gap-3">
                <MapPin className="h-5 w-5 shrink-0 text-brand mt-0.5" />
                <div><dt className="text-muted text-[12px]">Alamat</dt><dd className="text-ink font-medium">{address}</dd></div>
              </div>
            )}
            {phone && (
              <div className="flex gap-3">
                <Phone className="h-5 w-5 shrink-0 text-brand mt-0.5" />
                <div><dt className="text-muted text-[12px]">Telepon / WhatsApp</dt><dd><a href={`https://wa.me/${phone.replace(/\D/g, '')}`} target="_blank" rel="noreferrer" className="text-ink font-medium hover:text-brand">{phone}</a></dd></div>
              </div>
            )}
            {email && (
              <div className="flex gap-3">
                <Mail className="h-5 w-5 shrink-0 text-brand mt-0.5" />
                <div><dt className="text-muted text-[12px]">Email</dt><dd><a href={safeHref(`mailto:${email.replace(/[^\w.@+-]/g, '')}`)} className="text-ink font-medium hover:text-brand break-all">{email}</a></dd></div>
              </div>
            )}
            {website && (
              <div className="flex gap-3">
                <Globe className="h-5 w-5 shrink-0 text-brand mt-0.5" />
                <div><dt className="text-muted text-[12px]">Website</dt><dd><a href={safeHref(/^https?:\/\//i.test(website) ? website : `https://${website.replace(/^[^\w.-]+/, '')}`)} target="_blank" rel="noreferrer" className="text-ink font-medium hover:text-brand break-all">{website}</a></dd></div>
              </div>
            )}
            {!address && !phone && !email && !website && (
              <p className="text-muted">Informasi kontak belum dilengkapi.</p>
            )}
          </dl>
        </div>
      ),
    },
    Vacancies: {
      label: 'Lowongan (dinamis)',
      fields: {
        title: { type: 'text', label: 'Judul' },
        subtitle: { type: 'textarea', label: 'Subjudul' },
        subdomain: { type: 'text', label: 'Subdomain kantor (untuk memuat lowongan)' },
        emptyText: { type: 'text', label: 'Teks bila belum ada lowongan' },
        vacancies: {
          type: 'array',
          label: 'Lowongan (diisi otomatis dari data lowongan)',
          arrayFields: {
            id: { type: 'text', label: 'ID' },
            title: { type: 'text', label: 'Judul' },
            department: { type: 'text', label: 'Departemen' },
            location: { type: 'text', label: 'Lokasi' },
            employmentType: { type: 'text', label: 'Jenis' },
            salaryMin: { type: 'number', label: 'Gaji min (Rp)' },
            salaryMax: { type: 'number', label: 'Gaji maks (Rp)' },
          },
          getItemSummary: (item: { title?: string }) => item.title || 'Lowongan',
        },
      },
      defaultProps: {
        title: 'Lowongan Terbuka',
        subtitle: 'Temukan peran yang cocok dan kirim lamaran Anda langsung melalui website ini.',
        subdomain: '',
        emptyText: 'Belum ada lowongan terbuka',
        vacancies: [],
      },
      // Editor: muat lowongan terbaru dari API publik saat komponen
      // dimuat/ditambahkan. Di situs publik, lowongan disuntikkan
      // server-side (lihat lib/website/default-site.ts) — resolveData
      // tidak dijalankan oleh <Render>.
      resolveData: async (data) => {
        const subdomain = (data.props as { subdomain?: string } | undefined)?.subdomain;
        if (!subdomain) return { props: {} };
        try {
          const res = await fetch(`/api/public/vacancies?subdomain=${encodeURIComponent(subdomain)}`);
          const body = await res.json().catch(() => ({}));
          const items = Array.isArray(body?.data?.items) ? body.data.items : [];
          return {
            props: {
              vacancies: items.map((v: Record<string, unknown>) => ({
                id: String(v.id ?? ''),
                title: String(v.title ?? ''),
                department: (v.department as string) ?? '',
                location: (v.location as string) ?? '',
                employmentType: String(v.employmentType ?? ''),
                salaryMin: typeof v.salaryMin === 'number' ? v.salaryMin : 0,
                salaryMax: typeof v.salaryMax === 'number' ? v.salaryMax : 0,
              })),
            },
          };
        } catch {
          return { props: {} };
        }
      },
      render: ({ title, subtitle, vacancies }) => {
        const list = (vacancies as { id: string; title: string; department: string; location: string; employmentType: string; salaryMin: number; salaryMax: number }[]) ?? [];
        const rupiah = (n: number | null | undefined) =>
          n == null || n === 0 ? null : 'Rp' + Number(n).toLocaleString('id-ID');
        const empLabel = (t: string) =>
          ({ PKWTT: 'PKWTT (Tetap)', PKWT: 'PKWT (Kontrak)', FREELANCE: 'Freelance', MAGANG: 'Magang' })[t] ?? t;
        return (
          <section id="lowongan" className="bg-slate-50 dark:bg-slate-900/50 border-y border-line scroll-mt-16">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 sm:py-14">
              <p className="text-[12.5px] font-bold uppercase tracking-[0.14em] text-brand">Karir</p>
              <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
                <h2 className="text-2xl sm:text-3xl font-extrabold text-ink tracking-tight">{title}</h2>
                {list.length > 0 && <span className="badge-blue !text-[12.5px] !py-1 !px-3">{list.length} posisi</span>}
              </div>
              {subtitle && <p className="mt-2 text-[14px] text-muted max-w-2xl">{subtitle}</p>}
              {list.length === 0 ? (
                <div className="card !p-10 sm:!p-14 mt-6 text-center">
                  <Briefcase className="h-9 w-9 mx-auto text-muted" />
                  <p className="mt-4 text-[15px] font-semibold text-ink">Belum ada lowongan terbuka</p>
                  <p className="mt-1 text-[13.5px] text-muted">Silakan kembali lagi nanti atau hubungi kami untuk informasi lebih lanjut.</p>
                </div>
              ) : (
                <div className="mt-6 grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {list.map((v) => (
                    <a
                      key={v.id}
                      href={`lowongan/${v.id}`}
                      className="card !p-5 sm:!p-6 hover:border-brand/50 hover:shadow-pop hover:-translate-y-0.5 transition-all group flex flex-col"
                    >
                      <span className="badge-blue self-start">{empLabel(v.employmentType)}</span>
                      <h3 className="mt-3 text-[16.5px] font-bold text-ink group-hover:text-brand transition-colors leading-snug">{v.title}</h3>
                      <div className="mt-2.5 space-y-1.5 text-[13px] text-muted">
                        {v.department && <p className="flex items-center gap-1.5"><Building2 className="h-4 w-4 shrink-0" /><span className="truncate">{v.department}</span></p>}
                        {v.location && <p className="flex items-center gap-1.5"><MapPin className="h-4 w-4 shrink-0" /><span className="truncate">{v.location}</span></p>}
                        {(rupiah(v.salaryMin) || rupiah(v.salaryMax)) && (
                          <p className="flex items-center gap-1.5 font-semibold text-emerald-600 dark:text-emerald-400">
                            <Banknote className="h-4 w-4 shrink-0" />{rupiah(v.salaryMin) || '—'} – {rupiah(v.salaryMax) || '—'}
                          </p>
                        )}
                      </div>
                      <span className="mt-4 pt-4 border-t border-line/70 inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-brand mt-auto">
                        Lihat &amp; Lamar <ArrowRight className="h-4 w-4 group-hover:translate-x-0.5 transition-transform" />
                      </span>
                    </a>
                  ))}
                </div>
              )}
            </div>
          </section>
        );
      },
    },
    Footer: {
      label: 'Footer',
      fields: {
        siteName: { type: 'text', label: 'Nama kantor' },
        logoUrl: { type: 'text', label: 'URL logo' },
        copyright: { type: 'text', label: 'Teks hak cipta' },
      },
      defaultProps: {
        siteName: 'Nama Kantor',
        logoUrl: '',
        copyright: 'Seluruh hak cipta dilindungi.',
      },
      render: ({ siteName, logoUrl, copyright }) => (
        <footer className="border-t border-line bg-white dark:bg-slate-900">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
              <a href="." className="flex items-center gap-2.5">
                <LogoBadge name={siteName || 'K'} logoUrl={logoUrl} />
                <span className="text-[15px] font-extrabold text-ink">{siteName}</span>
              </a>
              <nav className="flex items-center gap-5 text-[13px] text-muted">
                <a href="#tentang" className="hover:text-ink transition-colors">Tentang</a>
                <a href="#lowongan" className="hover:text-ink transition-colors">Lowongan</a>
                <a href="#kontak" className="hover:text-ink transition-colors">Kontak</a>
              </nav>
            </div>
            <div className="mt-6 pt-6 border-t border-line/70 flex flex-col sm:flex-row items-center justify-between gap-2 text-[12.5px] text-muted">
              <p>© 2026 {siteName}. {copyright}</p>
              <p>Didukung oleh <a href="https://woork.id" className="font-semibold text-brand hover:underline">WOORK</a></p>
            </div>
          </div>
        </footer>
      ),
    },
  },
};
