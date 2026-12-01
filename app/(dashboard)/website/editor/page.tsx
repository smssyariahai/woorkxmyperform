// Website Builder 2.0 (Fase 1, Langkah 4) — editor visual Puck + Tiptap.
//
// Canvas drag-and-drop, tambah/pindah/hapus section & widget, edit teks
// inline (Heading) / panel samping (Text via Tiptap), panel properti,
// undo/redo, autosave draft (debounce 1,5 dtk) + indikator tersimpan,
// tombol Terbitkan (publish snapshot) + Pratinjau draft.
// Draft TIDAK mengubah situs live.
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Puck, usePuck, type Data } from '@measured/puck';
import '@measured/puck/puck.css';
import { ArrowLeft, Eye, Loader2, Redo2, Rocket, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { websiteConfig } from '@/lib/website/puck-config';
import { apiJson } from '@/lib/api-client';
import { EmptyState, Skeleton } from '@/components/ui/states';

type SaveState = 'memuat' | 'tersimpan' | 'menyimpan' | 'belum-tersimpan' | 'gagal';

interface SiteResponse {
  site: { id: string; name: string; isPublished: boolean; activePublicationId: string | null };
  homePage: { id: string; slug: string; title: string } | null;
  document: { id: string; content: Data; revision: number } | null;
  activePublication: { id: string; versionNumber: number } | null;
}

const SAVE_LABEL: Record<SaveState, string> = {
  memuat: 'Memuat…',
  tersimpan: 'Tersimpan',
  menyimpan: 'Menyimpan…',
  'belum-tersimpan': 'Belum tersimpan',
  gagal: 'Gagal menyimpan',
};

function HeaderActions({
  pageId,
  saveState,
  publishing,
  onPublish,
}: {
  pageId: string;
  saveState: SaveState;
  publishing: boolean;
  onPublish: () => void;
}) {
  const { history } = usePuck();
  return (
    <div className="flex items-center gap-1.5">
      <span
        className={`hidden sm:inline-flex items-center gap-1.5 text-[12px] font-medium mr-1 ${
          saveState === 'gagal' ? 'text-red-600' : saveState === 'belum-tersimpan' || saveState === 'menyimpan' ? 'text-amber-600' : 'text-muted'
        }`}
      >
        <span className={`h-2 w-2 rounded-full ${saveState === 'tersimpan' ? 'bg-emerald-500' : saveState === 'gagal' ? 'bg-red-500' : 'bg-amber-500'}`} />
        {SAVE_LABEL[saveState]}
      </span>
      <button
        type="button"
        onClick={() => history.back()}
        disabled={!history.hasPast}
        className="p-2 rounded-lg border border-line bg-white text-ink hover:bg-canvas disabled:opacity-40"
        title="Urungkan (Undo)"
        aria-label="Urungkan"
      >
        <Undo2 className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={() => history.forward()}
        disabled={!history.hasFuture}
        className="p-2 rounded-lg border border-line bg-white text-ink hover:bg-canvas disabled:opacity-40"
        title="Ulangi (Redo)"
        aria-label="Ulangi"
      >
        <Redo2 className="h-4 w-4" />
      </button>
      <Link
        href={`/website/preview?pageId=${pageId}`}
        target="_blank"
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-line bg-white text-[13px] font-semibold text-ink hover:bg-canvas"
      >
        <Eye className="h-4 w-4" /> Pratinjau
      </Link>
      <button
        type="button"
        onClick={onPublish}
        disabled={publishing}
        className="btn-primary !py-2 !px-3.5 !text-[13px] disabled:opacity-50"
      >
        {publishing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />}
        Terbitkan
      </button>
    </div>
  );
}

export default function WebsiteEditorPage() {
  const [site, setSite] = useState<SiteResponse | null>(null);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [saveState, setSaveState] = useState<SaveState>('memuat');
  const [publishing, setPublishing] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef(false);
  const pageIdRef = useRef('');

  useEffect(() => {
    let cancelled = false;
    apiJson<SiteResponse>('/api/website/site')
      .then((res) => {
        if (cancelled) return;
        setSite(res);
        pageIdRef.current = res.homePage?.id ?? '';
        setData((res.document?.content as Data) ?? { root: { props: { title: res.site.name } }, content: [] });
        setSaveState('tersimpan');
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message || 'Gagal memuat situs.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const saveDraft = useCallback(async (next: Data) => {
    const pageId = pageIdRef.current;
    if (!pageId) return;
    setSaveState('menyimpan');
    try {
      await apiJson(`/api/website/pages/${pageId}/document`, {
        method: 'PUT',
        body: JSON.stringify({ content: next }),
      });
      dirtyRef.current = false;
      setSaveState('tersimpan');
    } catch (e) {
      setSaveState('gagal');
      toast.error(e instanceof Error ? e.message : 'Gagal menyimpan draft.');
    }
  }, []);

  const handleChange = useCallback(
    (next: Data) => {
      setData(next);
      dirtyRef.current = true;
      setSaveState('belum-tersimpan');
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => saveDraft(next), 1500);
    },
    [saveDraft],
  );

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const handlePublish = useCallback(async () => {
    if (!site) return;
    setPublishing(true);
    try {
      const res = await apiJson<{ versionNumber: number }>(`/api/website/sites/${site.site.id}/publish`, {
        method: 'POST',
      });
      toast.success(`Situs diterbitkan (versi ${res.versionNumber}).`);
      setSite((s) => (s ? { ...s, site: { ...s.site, isPublished: true } } : s));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal menerbitkan situs.');
    } finally {
      setPublishing(false);
    }
  }, [site]);

  if (error) {
    return (
      <div className="p-6">
        <EmptyState title="Editor tidak dapat dimuat" description={error} />
        <Link href="/website" className="btn-secondary mt-4 inline-flex">
          <ArrowLeft className="h-4 w-4" /> Kembali ke Website Builder
        </Link>
      </div>
    );
  }
  if (!site || !data) {
    return (
      <div className="p-6 space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-[60vh] w-full" />
      </div>
    );
  }

  return (
    <div className="flex flex-col h-[calc(100dvh-180px)] min-h-[560px] -m-4 sm:-m-6">
      <div className="flex items-center gap-3 px-4 py-3 border-b border-line bg-white shrink-0">
        <Link href="/website" className="p-2 rounded-lg border border-line hover:bg-canvas" title="Kembali">
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div className="min-w-0">
          <h1 className="text-[15px] font-bold text-ink truncate">Editor Website — {site.site.name}</h1>
          <p className="text-[12px] text-muted">
            {site.site.isPublished ? 'Situs sudah terbit' : 'Belum pernah diterbitkan'} · Draft tersimpan otomatis
          </p>
        </div>
      </div>
      <div className="flex-1 min-h-0 [&_.Puck]:h-full">
        <Puck
          config={websiteConfig}
          data={data}
          onChange={handleChange}
          onPublish={() => handlePublish()}
          headerTitle="Website Builder"
          renderHeaderActions={() => (
            <HeaderActions
              pageId={pageIdRef.current}
              saveState={saveState}
              publishing={publishing}
              onPublish={handlePublish}
            />
          )}
        />
      </div>
    </div>
  );
}
