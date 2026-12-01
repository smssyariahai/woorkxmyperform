// Website Builder 2.0 (Fase 1) — dashboard modul Website.
//
// Status situs (terbit/belum), versi live, tombol Editor / Pratinjau /
// Terbitkan, riwayat publikasi + rollback, dan kuota template custom
// (maks 5). Semua teks Bahasa Indonesia.
'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Eye, Globe, History, PenLine, Rocket, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { apiJson } from '@/lib/api-client';
import { Badge, Card } from '@/components/ui/primitives';
import { EmptyState, Skeleton } from '@/components/ui/states';

interface SiteResponse {
  site: { id: string; name: string; isPublished: boolean; activePublicationId: string | null };
  homePage: { id: string; slug: string; title: string } | null;
  document: { revision: number } | null;
  activePublication: { id: string; versionNumber: number } | null;
}

interface PublicationItem {
  id: string;
  versionNumber: number;
  status: string;
  publishedBy: string | null;
  publishedAt: string;
  isActive: boolean;
}

export default function WebsiteDashboardPage() {
  const [site, setSite] = useState<SiteResponse | null>(null);
  const [pubs, setPubs] = useState<PublicationItem[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiJson<SiteResponse>('/api/website/site');
      setSite(res);
      if (res.site.id) {
        const list = await apiJson<{ items: PublicationItem[] }>(
          `/api/website/sites/${res.site.id}/publications`,
        );
        setPubs(list.items);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat situs.');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handlePublish = async () => {
    if (!site) return;
    setBusy(true);
    try {
      const res = await apiJson<{ versionNumber: number }>(`/api/website/sites/${site.site.id}/publish`, {
        method: 'POST',
      });
      toast.success(`Situs diterbitkan (versi ${res.versionNumber}).`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal menerbitkan situs.');
    } finally {
      setBusy(false);
    }
  };

  const handleRollback = async (pub: PublicationItem) => {
    if (!site) return;
    if (!window.confirm(`Kembalikan situs live ke versi ${pub.versionNumber}? Draft tidak berubah.`)) return;
    setBusy(true);
    try {
      await apiJson(`/api/website/sites/${site.site.id}/rollback`, {
        method: 'POST',
        body: JSON.stringify({ publicationId: pub.id }),
      });
      toast.success(`Situs dikembalikan ke versi ${pub.versionNumber}.`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal rollback.');
    } finally {
      setBusy(false);
    }
  };

  if (error) {
    return (
      <div className="p-6">
        <EmptyState title="Website Builder tidak dapat dimuat" description={error} />
      </div>
    );
  }
  if (!site) {
    return (
      <div className="p-6 space-y-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-ink">Website Builder</h1>
          <p className="text-[13.5px] text-muted mt-1">
            Situs publik kantor Anda — {site.site.name}. Kelola tampilan lewat editor visual, lalu terbitkan.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/website/preview" className="btn-secondary inline-flex">
            <Eye className="h-4 w-4" /> Pratinjau Draft
          </Link>
          <Link href="/website/editor" className="btn-primary inline-flex">
            <PenLine className="h-4 w-4" /> Buka Editor
          </Link>
        </div>
      </div>

      <div className="grid sm:grid-cols-3 gap-4">
        <Card className="!p-5">
          <p className="text-[12px] font-bold uppercase tracking-wide text-muted">Status situs</p>
          <p className="mt-2 flex items-center gap-2">
            <Globe className="h-5 w-5 text-brand" />
            {site.site.isPublished ? (
              <Badge className="bg-emerald-100 text-emerald-700">Tayang (versi {site.activePublication?.versionNumber ?? '—'})</Badge>
            ) : (
              <Badge className="bg-amber-100 text-amber-700">Belum diterbitkan</Badge>
            )}
          </p>
          <p className="mt-2 text-[13px] text-muted">
            Revisi draft: {site.document?.revision ?? '—'} · Halaman beranda: {site.homePage?.title ?? '—'}
          </p>
        </Card>
        <Card className="!p-5">
          <p className="text-[12px] font-bold uppercase tracking-wide text-muted">Terbitkan</p>
          <p className="mt-2 text-[13.5px] text-muted">
            Menerbitkan membuat snapshot dari draft saat ini dan menjadikannya versi live. Draft tetap bisa diedit
            setelahnya.
          </p>
          <button onClick={handlePublish} disabled={busy} className="btn-primary mt-3 !py-2 !text-[13px] disabled:opacity-50">
            <Rocket className="h-4 w-4" /> Terbitkan Sekarang
          </button>
        </Card>
        <Card className="!p-5">
          <p className="text-[12px] font-bold uppercase tracking-wide text-muted">Template custom</p>
          <p className="mt-2 text-[13.5px] text-muted">
            Maksimal 5 template custom per kantor. Template sistem (katalog WOORK) ditambahkan bertahap mulai Fase 3.
          </p>
          <p className="mt-3 text-[13px] font-semibold text-ink">Kuota: 5 template</p>
        </Card>
      </div>

      <Card className="!p-5">
        <h2 className="text-[15px] font-bold text-ink flex items-center gap-2">
          <History className="h-4 w-4" /> Riwayat Publikasi
        </h2>
        {pubs.length === 0 ? (
          <p className="mt-3 text-[13.5px] text-muted">
            Belum ada publikasi. Tekan &ldquo;Terbitkan Sekarang&rdquo; untuk menayangkan draft pertama Anda.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {pubs.map((p) => (
              <li key={p.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-[14px] text-ink">Versi {p.versionNumber}</span>
                  {p.isActive && <Badge className="ml-2 bg-emerald-100 text-emerald-700">Live</Badge>}
                  {p.status === 'superseded' && <Badge className="ml-2 bg-slate-100 text-slate-600">Digantikan</Badge>}
                  <p className="text-[12.5px] text-muted mt-0.5">
                    {new Date(p.publishedAt).toLocaleString('id-ID')}
                  </p>
                </div>
                {!p.isActive && (
                  <button
                    onClick={() => handleRollback(p)}
                    disabled={busy}
                    className="btn-secondary !py-1.5 !px-3 !text-[12.5px] disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Kembalikan ke versi ini
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
