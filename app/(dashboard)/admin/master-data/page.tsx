import { redirect } from 'next/navigation';
import { getAuthContext, getUserPlatformPermissions } from '@/lib/auth-helpers';
import { MasterDataClient } from '@/components/super/MasterDataClient';

export const metadata = { title: 'Preferensi Data Perusahaan — Administrator Pusat' };

export default async function MasterDataPage() {
  const ctx = await getAuthContext();
  if (!ctx) redirect('/login');
  let canManage = !!ctx.isSuperAdmin;
  if (!ctx.isSuperAdmin) {
    const pp = await getUserPlatformPermissions(ctx);
    if (!pp.has('PLATFORM_MASTER_DATA_VIEW') && !pp.has('PLATFORM_MASTER_DATA_MANAGE')) {
      redirect('/dashboard');
    }
    canManage = pp.has('PLATFORM_MASTER_DATA_MANAGE');
  }
  return <MasterDataClient canManage={canManage} />;
}
