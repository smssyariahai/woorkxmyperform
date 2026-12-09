import type { LucideIcon } from 'lucide-react';
import { Card } from '@/components/ui/primitives';

export interface StatCard {
  label: string;
  value: string;
  icon: LucideIcon;
  tone: string;
}

/** Seksi Kartu Statistik — satu unit dalam layout Kustomisasi Dashboard v2. */
export function StatsSection({ cards }: { cards: StatCard[] }) {
  return (
    <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
      {cards.map((c) => (
        <Card key={c.label} className="!p-5 transition-all duration-200 hover:shadow-md hover:-translate-y-0.5">
          <div className="flex items-center justify-between">
            <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${c.tone}`}>
              <c.icon className="h-5 w-5" />
            </span>
          </div>
          <p className="mt-4 text-[28px] font-bold text-ink leading-none">{c.value}</p>
          <p className="mt-1.5 text-[13px] text-muted">{c.label}</p>
        </Card>
      ))}
    </div>
  );
}
