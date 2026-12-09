import { Card, CardTitle, Avatar } from '@/components/ui/primitives';
import { timeAgo } from '@/lib/utils';

/** Seksi Aktivitas Terakhir — satu unit dalam layout Kustomisasi Dashboard v2. */
export function ActivitySection({ activities }: { activities: any[] }) {
  return (
    <Card>
      <CardTitle className="mb-4">Aktivitas Terakhir</CardTitle>
      <div className="space-y-1">
        {activities.length === 0 && (
          <p className="text-[13px] text-muted py-6 text-center">Belum ada aktivitas.</p>
        )}
        {activities.map((a: any) => (
          <div key={a.id} className="flex gap-3 py-2.5 border-b border-line/60 last:border-0">
            <Avatar name={a.actor?.name ?? 'Sistem'} size={32} />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] text-ink">
                <b>{a.actor?.name ?? 'Sistem'}</b> — {a.title}
                {a.customer && <> · <span className="text-muted">{a.customer.name}</span></>}
              </p>
              {a.description && <p className="text-[12px] text-muted truncate">{a.description}</p>}
              <p className="text-[11px] text-muted mt-0.5">{timeAgo(a.createdAt)}</p>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}
