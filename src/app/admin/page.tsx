import { redirect } from 'next/navigation';
import { hasValidAdminSessionServer } from '@/lib/auth';
import { AdminDashboard } from '@/components/AdminDashboard';

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const isSignedIn = await hasValidAdminSessionServer();
  if (!isSignedIn) {
    redirect('/admin/login');
  }
  return <AdminDashboard />;
}
