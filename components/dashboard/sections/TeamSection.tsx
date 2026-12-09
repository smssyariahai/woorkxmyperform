import { Card, CardTitle, Avatar } from '@/components/ui/primitives';

/** Seksi Performa Tim — satu unit dalam layout Kustomisasi Dashboard v2. */
export function TeamSection({ agents }: { agents: any[] }) {
  return (
    <Card>
      <CardTitle className="mb-4">Performa Tim</CardTitle>
      <div className="space-y-3">
        {agents.map((a: any, i: number) => (
          <div key={a.id} className="flex items-center gap-3">
            <span className="text-[12px] font-bold text-muted w-5">#{i + 1}</span>
            <Avatar name={a.name} size={32} />
            <span className="flex-1 text-[13px] font-medium text-ink truncate">{a.name}</span>
            <span className="text-[12px] text-muted">{a.messages} pesan</span>
            <span className="text-[12px] text-muted">{a.leads} lead</span>
          </div>
        ))}
        {agents.length === 0 && (
          <p className="text-[13px] text-muted py-4 text-center">Belum ada data tim.</p>
        )}
      </div>
    </Card>
  );
}
