import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as getReport } from './route';
import { GET as getExport } from './export/route';
import { getCurrentUserAdminState } from '@/lib/admin';
import { getAdminEarningsReport } from '@/lib/admin/reports/earnings';

vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn(async () => ({})) }));
vi.mock('@/lib/supabase-admin', () => ({ getSupabaseAdminClient: vi.fn(() => null) }));
vi.mock('@/lib/admin', () => ({ getCurrentUserAdminState: vi.fn() }));
vi.mock('@/lib/admin/reports/earnings', () => ({ getAdminEarningsReport: vi.fn() }));

describe('admin earnings report authorization', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['anonymous', { user: null, isAdmin: false }],
    ['ordinary owner', { user: { id: 'owner-user', email: 'owner@example.test' }, isAdmin: false }],
  ])('denies %s from both report and CSV endpoints', async (_label, state) => {
    vi.mocked(getCurrentUserAdminState).mockResolvedValue(state as never);
    const reportResponse = await getReport(new Request('https://app.test/api/admin/reports/earnings'));
    const exportResponse = await getExport(new Request('https://app.test/api/admin/reports/earnings/export?kind=reservations'));
    expect(reportResponse.status).toBe(401);
    expect(exportResponse.status).toBe(401);
    expect(getAdminEarningsReport).not.toHaveBeenCalled();
  });
});
