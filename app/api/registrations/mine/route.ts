// app/api/registrations/mine/route.ts — Login-lihat-status (2026-12-03).
// Status pendaftaran milik pendaftar yang sedang login (sesi pending).
// Sengaja TIDAK memakai requireAuth: sesi pending tidak punya
// organizationId sehingga requireAuth selalu 401 untuk mereka. Sesi dibaca
// lewat auth() langsung, lalu pendaftaran dicari dari platformUserId yang
// ditautkan saat submit. Pendaftaran lama (tanpa platformUserId) tidak
// terlihat di sini — PIC memakai tautan status di email.
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { masterPrisma } from '@/lib/tenant/master';
import { rotateRegistrationStatusToken } from '@/lib/tenant/tenant-registration';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await auth();
  const userId = (session?.user as any)?.id as string | undefined;
  if (!userId) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const reg = await masterPrisma.tenantRegistration.findFirst({
    where: { platformUserId: userId },
    select: {
      id: true,
      companyName: true,
      status: true,
      businessType: true,
      legalEntityType: true,
      decisionReason: true,
      decidedAt: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'desc' },
  });
  if (!reg) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  return NextResponse.json({
    id: reg.id,
    companyName: reg.companyName,
    status: reg.status,
    businessType: reg.businessType,
    legalEntityType: reg.legalEntityType,
    decisionReason: reg.decisionReason,
    decidedAt: reg.decidedAt,
    createdAt: reg.createdAt,
    // Token dipakai halaman status untuk tautan kirim ulang (revisi).
    // K-12: plaintext tidak tersimpan — rotasi token untuk sesi
    // pendaftar yang login ini (tautan email lama berhenti berlaku).
    statusToken: await rotateRegistrationStatusToken(reg.id),
  });
}
