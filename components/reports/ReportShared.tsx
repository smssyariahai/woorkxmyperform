'use client';

// Potongan UI bersama laporan Fase 4 (Inbox + CRM): filter rentang
// tanggal + zona waktu Indonesia, kartu ringkasan, tabel bernomor.
import { Card } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { REPORT_TIMEZONES, formatDurationId } from '@/lib/reports/range';

export { formatDurationId };

export function defaultRange(): { from: string; to: string } {
  const now = new Date();
  const to = now.toISOString().slice(0, 10);
  const from = new Date(now.getTime() - 29 * 86_400_000).toISOString().slice(0, 10);
  return { from, to };
}

export function rp(n: number): string {
  return `Rp ${n.toLocaleString('id-ID')}`;
}

export function RangeFilter({
  from, to, tz, onFrom, onTo, onTz, onApply, children,
}: {
  from: string; to: string; tz: string;
  onFrom: (v: string) => void; onTo: (v: string) => void; onTz: (v: string) => void;
  onApply: () => void;
  children?: React.ReactNode;
}) {
  return (
    <Card className="!p-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-[12.5px] text-muted">
          Dari
          <input type="date" className="input mt-1 !py-2" value={from} onChange={(e) => onFrom(e.target.value)} />
        </label>
        <label className="text-[12.5px] text-muted">
          Sampai
          <input type="date" className="input mt-1 !py-2" value={to} onChange={(e) => onTo(e.target.value)} />
        </label>
        <label className="text-[12.5px] text-muted">
          Zona waktu
          <select className="input mt-1 !py-2" value={tz} onChange={(e) => onTz(e.target.value)}>
            {REPORT_TIMEZONES.map((z) => (
              <option key={z} value={z}>{z}</option>
            ))}
          </select>
        </label>
        {children}
        <Button onClick={onApply}>Terapkan</Button>
      </div>
    </Card>
  );
}

export function SummaryCards({ cards }: { cards: Array<{ label: string; value: string; hint?: string }> }) {
  return (
    <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
      {cards.map((c) => (
        <Card key={c.label} className="!p-5">
          <p className="text-[24px] font-bold text-ink leading-none">{c.value}</p>
          <p className="mt-1.5 text-[13px] text-muted">{c.label}</p>
          {c.hint ? <p className="mt-1 text-[11.5px] text-muted">{c.hint}</p> : null}
        </Card>
      ))}
    </div>
  );
}

export function NumberedTable({
  title, head, rows, emptyText,
}: {
  title: string;
  head: string[];
  rows: Array<Array<string | number>>;
  emptyText: string;
}) {
  return (
    <Card className="!p-0 overflow-hidden">
      <div className="px-5 pt-4 pb-2">
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
      </div>
      {rows.length === 0 ? (
        <p className="px-5 pb-5 text-[13px] text-muted">{emptyText}</p>
      ) : (
        <div className="table-wrap !border-0 !rounded-none">
          <table className="table">
            <thead>
              <tr>
                <th className="w-11 !px-3 !text-center !normal-case">No</th>
                {head.map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  <td className="!px-3 text-center text-muted">{i + 1}</td>
                  {row.map((cell, j) => (
                    <td key={j}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function Definitions({ items }: { items: string[] }) {
  return (
    <Card className="!p-5">
      <h2 className="text-[15px] font-semibold text-ink">Definisi metrik</h2>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-[12.5px] text-muted">
        {items.map((d) => (
          <li key={d}>{d}</li>
        ))}
      </ul>
    </Card>
  );
}
