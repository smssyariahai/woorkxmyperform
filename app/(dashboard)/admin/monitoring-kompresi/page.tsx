import { redirect } from 'next/navigation';
import { getAuthContext, getUserPlatformPermissions } from '@/lib/auth-helpers';
import { CompressionMonitoringClient } from '@/components/super/CompressionMonitoringClient';

export const metadata = { title: 'Monitoring Kompresi — Administrator Pusat' };

export default async function CompressionMonitoringPage() {
  const ctx = await getAuthContext();
  if (!ctx) redirect('/login');
  if (!ctx.isSuperAdmin) {
    const pp = await getUserPlatformPermissions(ctx);
    if (!pp.has('PLATFORM_MASTER_DATA_VIEW') && !pp.has('PLATFORM_MASTER_DATA_MANAGE')) {
      redirect('/dashboard');
    }
  }
  return <CompressionMonitoringClient />;
}
