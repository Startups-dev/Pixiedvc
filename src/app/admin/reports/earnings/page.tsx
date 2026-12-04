import { requireAdminUser } from '@/lib/admin';
import AdminSubnav from '../../AdminSubnav';
import AdminEarningsClient from './AdminEarningsClient';

export const dynamic = 'force-dynamic';

export default async function AdminEarningsPage() {
  await requireAdminUser('/admin/reports/earnings');
  return <main className="mx-auto w-full max-w-[1600px] space-y-6 px-4 py-8 sm:px-6">
    <AdminSubnav current="earnings" />
    <AdminEarningsClient />
  </main>;
}
