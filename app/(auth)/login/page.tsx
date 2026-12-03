import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { getAuthContext, getUserPlatformPermissions } from '@/lib/auth-helpers';
import { LoginForm } from './LoginForm';

export default async function LoginPage() {
  // Login-lihat-status (2026-12-03): pendaftar pending yang sudah login
  // langsung diarahkan ke halaman Status Pendaftaran. getAuthContext()
  // mengembalikan null untuk mereka (tanpa organizationId), jadi sesi
  // dibaca lewat auth() langsung.
  const session = await auth();
  if ((session?.user as any)?.pendingRegistrationId) {
    redirect('/register/status');
  }
  // Sudah login: arahkan ke beranda sesuai peran. Middleware (edge) tidak
  // bisa melihat peran dari token, jadi pengecekan dilakukan di sini.
  const ctx = await getAuthContext();
  if (ctx) {
    const isAdmin = ctx.isSuperAdmin || (await getUserPlatformPermissions(ctx)).size > 0;
    redirect(isAdmin ? '/admin/dashboard' : '/dashboard');
  }
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
