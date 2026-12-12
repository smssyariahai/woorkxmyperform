// Ringkasan CRM untuk AI agent (Fase 4) — dari fondasi agregat yang
// sama dengan laporan CRM (lib/reports/crm.ts), data tenant nyata,
// batas hasil jelas, jawaban jujur bila data kosong.
import { getCrmReport } from '../reports/crm';
import { parseReportRange } from '../reports/range';

export interface CrmAiSummary {
  kosong: boolean;
  ringkasan: string;
  data: Record<string, unknown>;
}

function rp(n: number): string {
  return `Rp ${n.toLocaleString('id-ID')}`;
}

/**
 * Jawaban CRM terstruktur: pipeline, deal, follow-up terlambat/jatuh
 * tempo, konversi, per owner/stage. `focus` membatasi penekanan
 * ringkasan (pipeline|deal|followup|konversi) tanpa menyembunyikan
 * angka kunci lain dari data.
 */
export async function summarizeCrmForAi(
  client: any,
  organizationId: string,
  opts?: { focus?: string; now?: Date },
): Promise<CrmAiSummary> {
  const now = opts?.now ?? new Date();
  const parsed = parseReportRange(new URLSearchParams(), { now });
  if (!parsed.ok) throw new Error(parsed.error);
  const report = await getCrmReport(client, organizationId, parsed.range, {}, now);
  const s = report.summary;
  const kosong =
    s.totalLeads === 0 && s.openDeals === 0 && report.followUps.pendingTotal === 0;

  const data: Record<string, unknown> = {
    periode: `${report.range.from} s.d. ${report.range.to} (${report.range.timezone})`,
    kosong,
    nilai_pipeline: s.pipelineValue,
    deal_berjalan: s.openDeals,
    deal_tanpa_nilai: s.openDealsWithoutValue,
    total_lead: s.totalLeads,
    lead_baru_periode: s.leadsCreatedInRange,
    deal_baru_periode: s.dealsCreatedInRange,
    menang_periode: s.wonInRange,
    kalah_periode: s.lostInRange,
    riwayat_stage_periode: s.stageEventsInRange,
    followup_terlambat: s.followUpOverdue,
    followup_jatuh_tempo_7_hari: s.followUpDue7Days,
    per_stage_lead: report.leadStages.map((r) => ({
      stage: r.stage, lead: r.leads, nilai: r.value,
    })),
    per_stage_deal: report.dealStages.map((r) => ({
      stage: r.stage, deal_berjalan: r.openDeals, nilai: r.value,
    })),
    konversi_antar_stage: report.conversion.map((c) => ({
      dari: c.fromStage,
      ke: c.toStage,
      masuk: c.enteredFrom,
      lanjut: c.movedToNext,
      persen: c.ratePercent,
    })),
    per_owner: report.byOwner.slice(0, 10).map((o) => ({
      owner: o.ownerName,
      lead: o.leads,
      deal_berjalan: o.openDeals,
      nilai_pipeline: o.pipelineValue,
      deal_menang: o.wonDeals,
      nilai_menang: o.wonValue,
      followup_terlambat: o.followUpOverdue,
    })),
    followup_terlambat_teratas: report.followUps.topOverdue.map((f) => ({
      pelanggan: f.customerName,
      terjadwal: f.scheduledAt.toISOString(),
      penanggung_jawab: f.assignedToName,
    })),
  };

  if (kosong) {
    return {
      kosong,
      ringkasan:
        'Data CRM belum tersedia: belum ada lead, deal berjalan, atau follow-up tercatat di kantor ini. ' +
        'Saya tidak mengarang angka — tambahkan pelanggan/lead/deal dulu di menu CRM, lalu minta rekap lagi.',
      data,
    };
  }

  const lines: string[] = [];
  lines.push(
    `Pipeline CRM saat ini: ${s.openDeals} deal berjalan senilai ${rp(s.pipelineValue)}` +
      (s.openDealsWithoutValue ? ` (${s.openDealsWithoutValue} deal belum diisi nilainya)` : '') +
      `, ${s.totalLeads} lead tercatat.`,
  );
  const stageText = report.leadStages
    .filter((r) => r.leads > 0)
    .map((r) => `${r.stage} ${r.leads}`)
    .join(', ');
  if (stageText) lines.push(`Lead per stage: ${stageText}.`);
  lines.push(
    `Follow-up: ${s.followUpOverdue} terlambat, ${s.followUpDue7Days} jatuh tempo dalam 7 hari.` +
      (report.followUps.topOverdue.length
        ? ` Terlambat teratas: ${report.followUps.topOverdue
            .slice(0, 3)
            .map((f) => f.customerName)
            .join(', ')}.`
        : ''),
  );
  if (s.stageEventsInRange > 0) {
    const conv = report.conversion
      .filter((c) => c.enteredFrom > 0)
      .map((c) => `${c.fromStage}→${c.toStage} ${c.movedToNext}/${c.enteredFrom} (${c.ratePercent ?? 0}%)`)
      .join(', ');
    lines.push(
      `Periode ${report.range.from} s.d. ${report.range.to}: ${s.wonInRange} menang, ${s.lostInRange} kalah.` +
        (conv ? ` Konversi antar-stage: ${conv}.` : ''),
    );
  } else {
    lines.push(
      'Konversi antar-stage periode ini belum tersedia: belum ada riwayat perubahan stage tercatat dalam rentang ini.',
    );
  }
  const topOwner = report.byOwner.find((o) => o.pipelineValue > 0 || o.leads > 0);
  if (topOwner) {
    lines.push(
      `Owner teratas: ${topOwner.ownerName} (${topOwner.leads} lead, pipeline ${rp(topOwner.pipelineValue)}).`,
    );
  }
  return { kosong, ringkasan: lines.join(' '), data };
}
