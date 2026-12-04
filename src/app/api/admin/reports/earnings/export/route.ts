import { NextResponse } from 'next/server';
import { getCurrentUserAdminState } from '@/lib/admin';
import { buildReservationEarningsCsv, buildTransactionEarningsCsv } from '@/lib/admin/reports/earnings-csv';
import { getAdminEarningsReport } from '@/lib/admin/reports/earnings';
import { parseEarningsFilters } from '@/lib/admin/reports/earnings-filters';
import { getSupabaseAdminClient } from '@/lib/supabase-admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const supabase = await createSupabaseServerClient();
  const { user, isAdmin } = await getCurrentUserAdminState(supabase);
  if (!user || !isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const url = new URL(request.url);
  const kind = url.searchParams.get('kind');
  if (kind !== 'reservations' && kind !== 'transactions' && kind !== 'undated') {
    return NextResponse.json({ error: 'Invalid export kind.' }, { status: 400 });
  }
  try {
    const filters = parseEarningsFilters(url);
    const report = await getAdminEarningsReport(getSupabaseAdminClient() ?? supabase, filters);
    const csv = kind === 'reservations'
      ? buildReservationEarningsCsv(report.rows)
      : buildTransactionEarningsCsv(kind === 'undated' ? report.undatedEvents : report.events);
    return new NextResponse(`\uFEFF${csv}`, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="earnings-${kind}-${filters.start}-to-${filters.end}.csv"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Unable to export the earnings report.' }, { status: 500 });
  }
}
