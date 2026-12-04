import { NextResponse } from 'next/server';
import { getCurrentUserAdminState } from '@/lib/admin';
import { getAdminEarningsReport } from '@/lib/admin/reports/earnings';
import { parseEarningsFilters } from '@/lib/admin/reports/earnings-filters';
import { getSupabaseAdminClient } from '@/lib/supabase-admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const supabase = await createSupabaseServerClient();
  const { user, isAdmin } = await getCurrentUserAdminState(supabase);
  if (!user || !isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const filters = parseEarningsFilters(new URL(request.url));
    const client = getSupabaseAdminClient() ?? supabase;
    const report = await getAdminEarningsReport(client, filters);
    return NextResponse.json({ ok: true, filters, report }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Unable to load the earnings report.' }, { status: 500 });
  }
}
