// Website Builder 2.0 (Fase 1, Langkah 5) — pratinjau privat draft.
//
// Merender dokumen DRAFT (bukan live) lewat WebsiteRenderer yang sama
// dengan situs publik. Privat: dokumen hanya bisa dibaca lewat API
// yang butuh sesi + WEBSITE_VIEW. ?pageId=… bila kosong → beranda.
'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import type { Data } from '@measured/puck';
import { ArrowLeft, Eye } from 'lucide-react';
import { apiJson } from '@/lib/api-client';
import { WebsiteRenderer } from '@/components/website/WebsiteRenderer';
import { EmptyState, Skeleton } from '@/components/ui/states';

function PreviewInner() {
  const searchParams = useSearchParams();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let pageId = searchParams.get('pageId');
        if (!pageId) {
          const site = await apiJson<{ homePage: { id: string } | null }>('/api/website/site');
          pageId = site.homePage?.id ?? null;
        }
        if (!pageId) throw new Error('Halaman beranda belum dibuat.');
        const doc = await apiJson<{ content: Data }>(`/api/website/pages/${pageId}/document`);
        if (!cancelled) setData(doc.content);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Gagal memuat pratinjau.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [searchParams]);

  if (error) {
    return (
      <div className="p-6">
        <EmptyState title="Pratinjau tidak dapat dimuat" description={error} />
        <Link href="/website" className="btn-secondary mt-4 inline-flex">
          <ArrowLeft className="h-4 w-4" /> Kembali ke Website Builder
        </Link>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="p-6 space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-[60vh] w-full" />
      </div>
    );
  }
  return (
    <div>
      <div className="sticky top-0 z-40 flex items-center justify-between gap-3 px-4 py-2.5 bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800 text-[13px]">
        <span className="inline-flex items-center gap-2 font-semibold text-amber-800 dark:text-amber-200">
          <Eye className="h-4 w-4" /> Mode pratinjau — ini DRAFT, belum tayang di situs publik.
        </span>
        <Link href="/website/editor" className="font-semibold text-brand hover:underline shrink-0">
          Kembali ke Editor
        </Link>
      </div>
      <WebsiteRenderer data={data} />
    </div>
  );
}

export default function WebsitePreviewPage() {
  return (
    <Suspense
      fallback={
        <div className="p-6 space-y-4">
          <Skeleton className="h-10 w-64" />
          <Skeleton className="h-[60vh] w-full" />
        </div>
      }
    >
      <PreviewInner />
    </Suspense>
  );
}
