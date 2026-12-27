import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase-server', () => ({
  createSupabaseServerClient: vi.fn(),
}));
vi.mock('@/lib/admin-emails', () => ({
  emailIsAllowedForAdmin: vi.fn((email: string | null | undefined) => email === 'admin@example.test'),
}));
vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdminClient: vi.fn(),
}));
vi.mock('@/lib/affiliate-conversions', () => ({
  ensureAffiliateConversionForBooking: vi.fn(),
}));

import { createSupabaseServerClient } from '@/lib/supabase-server';
import { getSupabaseAdminClient } from '@/lib/supabase-admin';
import { POST } from './route';

const BOOKING_ID = '06a1d183-102b-468e-8bc2-f05d2580a0e9';
const ORIGINAL_BOOKING = {
  id: BOOKING_ID,
  status: 'submitted',
  is_test_booking: false,
  renter_id: 'synthetic-guest',
  affiliate_id: 'synthetic-hillai',
  referral_code: 'hillai',
  affiliate_ready_stay_commission_arrangement_id: 'synthetic-arrangement',
  affiliate_commission_terms_snapshot: {
    kind: 'fixed_ready_stay',
    currency: 'USD',
    fixed_commission_cents: 6000,
    payout_milestone: 'actual_check_in',
  },
};

type State = {
  user: { id: string; email: string } | null;
  booking: typeof ORIGINAL_BOOKING | null;
  updateError: { message: string } | null;
  activity: Record<string, unknown>[];
  activityInsert: ReturnType<typeof vi.fn>;
};

function makeClients(initialUser: State['user'] = { id: 'admin-1', email: 'admin@example.test' }) {
  const state: State = {
    user: initialUser,
    booking: { ...ORIGINAL_BOOKING },
    updateError: null,
    activity: [],
    activityInsert: vi.fn(async (row: Record<string, unknown>) => {
      state.activity.push(row);
      return { error: null };
    }),
  };

  const adminClient = {
    from: vi.fn((table: string) => {
      if (table === 'guest_request_activity') {
        return { insert: state.activityInsert };
      }

      if (table !== 'booking_requests') throw new Error(`Unexpected table ${table}`);

      return {
        select: vi.fn(() => {
          const filters: Record<string, unknown> = {};
          const query = {
            eq: vi.fn((column: string, value: unknown) => {
              filters[column] = value;
              return query;
            }),
            is: vi.fn((column: string, value: unknown) => {
              filters[column] = value;
              return query;
            }),
            maybeSingle: vi.fn(async () => {
              const matches = state.booking && state.booking.id === filters.id;
              return { data: matches ? { ...state.booking } : null, error: null };
            }),
          };
          return query;
        }),
        update: vi.fn((values: Partial<typeof ORIGINAL_BOOKING>) => {
          const filters: Record<string, unknown> = {};
          const query = {
            eq: vi.fn((column: string, value: unknown) => {
              filters[column] = value;
              return query;
            }),
            is: vi.fn((column: string, value: unknown) => {
              filters[column] = value;
              return query;
            }),
            select: vi.fn(() => query),
            maybeSingle: vi.fn(async () => {
              if (state.updateError) return { data: null, error: state.updateError };
              if (!state.booking || state.booking.id !== filters.id) return { data: null, error: null };
              if (Object.hasOwn(filters, 'status') && state.booking.status !== filters.status) {
                return { data: null, error: null };
              }
              if (Object.hasOwn(filters, 'status') && filters.status === null && state.booking.status !== null) {
                return { data: null, error: null };
              }
              state.booking = { ...state.booking, ...values };
              return { data: { id: state.booking.id, status: state.booking.status }, error: null };
            }),
          };
          return query;
        }),
      };
    }),
  };

  const sessionClient = {
    auth: { getUser: vi.fn(async () => ({ data: { user: state.user } })) },
    from: vi.fn(() => {
      throw new Error('The session client must not read or update privileged booking rows');
    }),
  };

  vi.mocked(createSupabaseServerClient).mockResolvedValue(sessionClient as never);
  vi.mocked(getSupabaseAdminClient).mockReturnValue(adminClient as never);
  return { state, sessionClient, adminClient };
}

function makeRequest(status = 'cancelled', clientEmail?: string) {
  return new Request('https://hannadvc.com/api/admin/guests/status', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requestId: BOOKING_ID,
      status,
      note: 'Authorized verification cancellation.',
      email: clientEmail,
    }),
  });
}

describe('admin guest request status route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('allows an authorized admin to cancel an existing unpaid request using the privileged client and records one audit entry', async () => {
    const { state, sessionClient, adminClient } = makeClients();

    const response = await POST(makeRequest('cancelled', 'admin@example.test'));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(sessionClient.from).not.toHaveBeenCalled();
    expect(adminClient.from).toHaveBeenCalledWith('booking_requests');
    expect(adminClient.from).toHaveBeenCalledWith('guest_request_activity');
    expect(state.booking?.status).toBe('cancelled');
    expect(state.booking?.affiliate_id).toBe(ORIGINAL_BOOKING.affiliate_id);
    expect(state.booking?.referral_code).toBe('hillai');
    expect(state.booking?.affiliate_ready_stay_commission_arrangement_id).toBe('synthetic-arrangement');
    expect(state.booking?.affiliate_commission_terms_snapshot).toEqual(ORIGINAL_BOOKING.affiliate_commission_terms_snapshot);
    expect(state.activity).toEqual([
      expect.objectContaining({
        request_id: BOOKING_ID,
        author_id: 'admin-1',
        kind: 'status_change',
        from_status: 'submitted',
        to_status: 'cancelled',
      }),
    ]);
  });

  it('denies anonymous callers before requesting the privileged client', async () => {
    const { adminClient } = makeClients(null);

    const response = await POST(makeRequest());

    expect(response.status).toBe(401);
    expect(adminClient.from).not.toHaveBeenCalled();
    expect(getSupabaseAdminClient).not.toHaveBeenCalled();
  });

  it('denies authenticated non-admin callers before requesting the privileged client', async () => {
    const { adminClient } = makeClients({ id: 'user-1', email: 'guest@example.test' });

    const response = await POST(makeRequest('cancelled', 'admin@example.test'));

    expect(response.status).toBe(401);
    expect(adminClient.from).not.toHaveBeenCalled();
    expect(getSupabaseAdminClient).not.toHaveBeenCalled();
  });

  it('returns 404 for a genuinely missing request', async () => {
    const { state } = makeClients();
    state.booking = null;

    const response = await POST(makeRequest());

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'Request not found' });
    expect(state.activity).toHaveLength(0);
  });

  it('treats repeated cancellation as an idempotent no-op without duplicate audit entries', async () => {
    const { state } = makeClients();

    const first = await POST(makeRequest());
    const second = await POST(makeRequest());

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ ok: true, unchanged: true });
    expect(state.activity).toHaveLength(1);
    expect(state.booking?.affiliate_commission_terms_snapshot).toEqual(ORIGINAL_BOOKING.affiliate_commission_terms_snapshot);
  });

  it('keeps the existing test-booking restriction', async () => {
    const { state } = makeClients();
    state.booking = { ...ORIGINAL_BOOKING, is_test_booking: true };

    const response = await POST(makeRequest());

    expect(response.status).toBe(409);
    expect(state.activity).toHaveLength(0);
  });
});
