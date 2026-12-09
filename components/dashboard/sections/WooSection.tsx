import Link from 'next/link';
import { Bot, Sparkles } from 'lucide-react';
import { Card } from '@/components/ui/primitives';

/** Seksi Kartu Woo / Bot — satu unit dalam layout Kustomisasi Dashboard v2. */
export function WooSection() {
  return (
    <Card className="!bg-brand-900 !border-brand-900">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 text-white shrink-0">
          <Bot className="h-5 w-5" />
        </span>
        <div>
          <p className="text-[15px] font-semibold text-white">Woo sedang menangani percakapan</p>
          <p className="mt-1 text-[13px] text-white/70">
            Biarkan Woo menyapa pelanggan baru dan mengkualifikasi lead otomatis.
          </p>
          <Link
            href="/bot"
            className="mt-3 inline-flex items-center gap-1.5 rounded-btn bg-white px-4 py-2 text-[13px] font-semibold text-brand-900 hover:bg-brand-50"
          >
            <Sparkles className="h-4 w-4" /> Kelola Bot
          </Link>
        </div>
      </div>
    </Card>
  );
}
