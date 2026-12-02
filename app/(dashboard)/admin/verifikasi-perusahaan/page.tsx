import { redirect } from 'next/navigation';
import { getAuthContext, getUserPlatformPermissions } from '@/lib/auth-helpers';
import { CompanyVerificationClient } from '@/components/super/CompanyVerificationClient';

export const metadata = { title: 'Verifikasi Perusahaan — Administrator Pusat' };

export default async function CompanyVerificationPage() {
  const ctx = await getAuthContext();
  if (!ctx) redirect('/login');
  if (!ctx.isSuperAdmin) {
    const pp = await getUserPlatformPermissions(ctx);
    if (!pp.has('PLATFORM_REGISTRATIONS_VIEW') && !pp.has('PLATFORM_REGISTRATIONS_MANAGE')) redirect('/dashboard');
  }
  return <CompanyVerificationClient />;
}
