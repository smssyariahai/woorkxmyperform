import { redirect } from 'next/navigation';
import { getAuthContext, getUserPlatformPermissions } from '@/lib/auth-helpers';
import { CompanyVerificationDetailClient } from '@/components/super/CompanyVerificationDetailClient';

export const metadata = { title: 'Detail Verifikasi Perusahaan — Administrator Pusat' };

export default async function CompanyVerificationDetailPage({
  params,
}: {
  params: { tenantCode: string };
}) {
  const ctx = await getAuthContext();
  if (!ctx) redirect('/login');
  let canReview = !!ctx.isSuperAdmin;
  if (!ctx.isSuperAdmin) {
    const pp = await getUserPlatformPermissions(ctx);
    if (!pp.has('PLATFORM_REGISTRATIONS_VIEW') && !pp.has('PLATFORM_REGISTRATIONS_MANAGE')) {
      redirect('/dashboard');
    }
    canReview = pp.has('PLATFORM_REGISTRATIONS_MANAGE');
  }
  return <CompanyVerificationDetailClient tenantCode={params.tenantCode} canReview={canReview} />;
}
