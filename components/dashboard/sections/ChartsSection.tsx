import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Card, CardTitle, Badge } from '@/components/ui/primitives';
import { ConversationChart, PipelineChart } from '@/components/dashboard/charts';

/**
 * Seksi Grafik — Grafik Percakapan + Pipeline Lead sebagai SATU unit dalam
 * layout Kustomisasi Dashboard v2 (keduanya selalu tampil/bersembunyi
 * bersama, dalam grid 2 kolom yang sama seperti sebelumnya).
 */
export function ChartsSection({
  conversationsByDay,
  leadsByStage,
}: {
  conversationsByDay: Array<{ day: string; count: number }>;
  leadsByStage: Array<{ name: string; color: string; count: number }>;
}) {
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <Card>
        <div className="flex items-center justify-between mb-4">
          <CardTitle>Grafik Percakapan</CardTitle>
          <Badge tone="blue">7 hari terakhir</Badge>
        </div>
        <ConversationChart data={conversationsByDay} />
      </Card>
      <Card>
        <div className="flex items-center justify-between mb-4">
          <CardTitle>Pipeline Lead</CardTitle>
          <Link href="/crm/leads" className="text-[13px] font-semibold text-brand hover:underline inline-flex items-center gap-1">
            Lihat kanban <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
        <PipelineChart data={leadsByStage} />
      </Card>
    </div>
  );
}
