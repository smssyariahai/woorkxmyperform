// Agregasi monitoring kompresi lintas tenant — WOORK Company Management
// 2.1, Fase 8 (Admin & Monitoring).
//
// DATA AKTUAL, bukan angka palsu: dibaca dari DocumentProcessingJob +
// CompanyDocument di SETIAP database tenant AKTIF (pola antrean
// verifikasi Fase 5: loop tenant, best-effort per tenant — satu DB yang
// tidak bisa dibaca tidak menggagalkan seluruh dashboard).
// Bila belum ada satu pun job (hasData=false), UI menampilkan
// "data belum tersedia" — JANGAN angka karangan.
//
// Satuan: byte untuk ukuran; savingsPct = (original-final)/original*100.
import { masterPrisma } from '@/lib/tenant/master';
import { getTenantClientForCode } from '@/lib/tenant/resolver';

export interface CompressionByBucket {
  key: string;
  jobs: number;
  completed: number;
  failed: number;
  originalBytes: number;
  finalBytes: number;
  savedBytes: number;
}

export interface CompressionJobRow {
  tenantCode: string;
  companyName: string;
  fileName: string;
  status: string;
  engine: string | null;
  profile: string | null;
  method: string | null;
  originalSize: number;
  finalSize: number | null;
  savingsPct: number | null;
  durationMs: number | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface CompressionPerTenant {
  tenantCode: string;
  companyName: string;
  jobs: number;
  completed: number;
  failed: number;
  savedBytes: number;
  documentsCompressed: number;
}

export interface CompressionStats {
  hasData: boolean;
  tenantsScanned: number;
  tenantsFailed: string[];
  jobsTotal: number;
  byStatus: Record<string, number>;
  completed: number;
  failed: number;
  totalOriginalBytes: number;
  totalFinalBytes: number;
  totalSavedBytes: number;
  totalSavedPct: number | null;
  byEngine: CompressionByBucket[];
  byMethod: CompressionByBucket[];
  perTenant: CompressionPerTenant[];
  recentJobs: CompressionJobRow[];
  failedJobs: CompressionJobRow[];
  documentsWithSavings: number;
}

const TERMINAL_FAILED = new Set(['FAILED']);
const TERMINAL_COMPLETED = new Set(['COMPLETED']);

function emptyBucket(key: string): CompressionByBucket {
  return { key, jobs: 0, completed: 0, failed: 0, originalBytes: 0, finalBytes: 0, savedBytes: 0 };
}

export async function getCompressionStats(): Promise<CompressionStats> {
  const tenants = await masterPrisma.tenant.findMany({
    where: { tenantStatus: 'ACTIVE' },
    orderBy: { companyName: 'asc' },
    select: { id: true, tenantCode: true, companyName: true },
  });

  const byStatus: Record<string, number> = {};
  const byEngine = new Map<string, CompressionByBucket>();
  const byMethod = new Map<string, CompressionByBucket>();
  const perTenant: CompressionPerTenant[] = [];
  const allJobs: CompressionJobRow[] = [];
  const tenantsFailed: string[] = [];
  let jobsTotal = 0;
  let completed = 0;
  let failed = 0;
  let totalOriginalBytes = 0;
  let totalFinalBytes = 0;
  let documentsWithSavings = 0;

  for (const t of tenants) {
    try {
      const client = await getTenantClientForCode(t.tenantCode);
      const [jobs, docAgg] = await Promise.all([
        client.documentProcessingJob.findMany({
          orderBy: { createdAt: 'desc' },
          take: 500,
        }),
        client.companyDocument.aggregate({
          _count: { _all: true },
          where: { compressionSavingsPct: { not: null } },
        }),
      ]);
      documentsWithSavings += docAgg._count._all;
      let tJobs = 0;
      let tCompleted = 0;
      let tFailed = 0;
      let tSaved = 0;
      for (const j of jobs) {
        tJobs += 1;
        jobsTotal += 1;
        byStatus[j.status] = (byStatus[j.status] ?? 0) + 1;
        const isCompleted = TERMINAL_COMPLETED.has(j.status);
        const isFailed = TERMINAL_FAILED.has(j.status);
        if (isCompleted) tCompleted += 1;
        if (isFailed) tFailed += 1;
        if (isCompleted) completed += 1;
        if (isFailed) failed += 1;
        const original = j.originalSize ?? 0;
        const final = j.finalSize ?? null;
        const saved = isCompleted && final !== null ? Math.max(0, original - final) : 0;
        if (isCompleted) {
          totalOriginalBytes += original;
          totalFinalBytes += final ?? original;
          tSaved += saved;
        }
        const engineKey = j.engine ?? 'tanpa engine';
        const methodKey = j.method ?? 'tanpa metode';
        for (const [map, key] of [
          [byEngine, engineKey],
          [byMethod, methodKey],
        ] as const) {
          let b = map.get(key);
          if (!b) {
            b = emptyBucket(key);
            map.set(key, b);
          }
          b.jobs += 1;
          if (isCompleted) b.completed += 1;
          if (isFailed) b.failed += 1;
          if (isCompleted) {
            b.originalBytes += original;
            b.finalBytes += final ?? original;
            b.savedBytes += saved;
          }
        }
        allJobs.push({
          tenantCode: t.tenantCode,
          companyName: t.companyName,
          fileName: j.fileName,
          status: j.status,
          engine: j.engine,
          profile: j.profile,
          method: j.method,
          originalSize: original,
          finalSize: final,
          savingsPct: j.savingsPct,
          durationMs: j.durationMs,
          errorMessage: j.errorMessage,
          createdAt: j.createdAt.toISOString(),
        });
      }
      perTenant.push({
        tenantCode: t.tenantCode,
        companyName: t.companyName,
        jobs: tJobs,
        completed: tCompleted,
        failed: tFailed,
        savedBytes: tSaved,
        documentsCompressed: docAgg._count._all,
      });
    } catch {
      tenantsFailed.push(t.tenantCode);
    }
  }

  allJobs.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const sortBucket = (a: CompressionByBucket, b: CompressionByBucket) =>
    b.savedBytes - a.savedBytes || b.jobs - a.jobs;
  const totalSavedBytes = Math.max(0, totalOriginalBytes - totalFinalBytes);
  return {
    hasData: jobsTotal > 0,
    tenantsScanned: tenants.length - tenantsFailed.length,
    tenantsFailed,
    jobsTotal,
    byStatus,
    completed,
    failed,
    totalOriginalBytes,
    totalFinalBytes,
    totalSavedBytes,
    totalSavedPct:
      totalOriginalBytes > 0
        ? Math.round(((totalOriginalBytes - totalFinalBytes) / totalOriginalBytes) * 1000) / 10
        : null,
    byEngine: [...byEngine.values()].sort(sortBucket),
    byMethod: [...byMethod.values()].sort(sortBucket),
    perTenant: perTenant.sort((a, b) => b.jobs - a.jobs),
    recentJobs: allJobs.slice(0, 20),
    failedJobs: allJobs.filter((j) => j.status === 'FAILED').slice(0, 20),
    documentsWithSavings,
  };
}
