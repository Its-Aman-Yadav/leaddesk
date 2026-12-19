import { redirect } from 'next/navigation';
import { getAdminSessionServer } from '@/lib/auth';
import { AdminDashboard } from '@/components/AdminDashboard';

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const session = await getAdminSessionServer();
  if (!session) {
    redirect('/admin/login');
  }
  return <AdminDashboard adminEmail={session.email} />;
}
