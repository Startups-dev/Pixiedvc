import { beforeEach, describe, expect, it, vi } from "vitest";

const { adminClient } = vi.hoisted(() => ({ adminClient: vi.fn() }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: adminClient }));

import { ensureAffiliateConversionForBooking } from "@/lib/affiliate-conversions";

type Row = Record<string, unknown>;
function makeDb(seed: Record<string, Row[]>) {
  const tables = Object.fromEntries(Object.entries(seed).map(([name, rows]) => [name, [...rows]])) as Record<string, Row[]>;
  const inserted: Row[] = [];
  const client = {
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = [];
      let pendingInsert: Row | null = null;
      let pendingUpdate: Row | null = null;
      const matchingRows = () => (tables[table] ?? []).filter((row) => filters.every((test) => test(row)));
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = (key: string, value: unknown) => { filters.push((row) => row[key] === value); return chain; };
      chain.in = (key: string, values: unknown[]) => { filters.push((row) => values.includes(row[key])); return chain; };
      chain.is = (key: string, value: unknown) => { filters.push((row) => row[key] === value); return chain; };
      chain.not = () => chain;
      chain.order = () => chain;
      chain.limit = () => chain;
      chain.maybeSingle = async () => ({ data: matchingRows()[0] ?? null, error: null });
      chain.insert = (row: Row) => { pendingInsert = row; return chain; };
      chain.update = (row: Row) => { pendingUpdate = row; return chain; };
      chain.single = async () => {
        const row = { id: `conversion-${inserted.length + 1}`, ...(pendingInsert ?? {}) };
        inserted.push(row);
        tables[table] = [...(tables[table] ?? []), row];
        return { data: row, error: null };
      };
      chain.then = (resolve: (value: unknown) => unknown) => {
        if (pendingUpdate) {
          const matches = matchingRows();
          for (const match of matches) Object.assign(match, pendingUpdate);
          return resolve({ data: matches, error: null });
        }
        return resolve({ data: matchingRows(), error: null });
      };
      return chain;
    },
  };
  return { client, tables, inserted };
}

function booking(extra: Row = {}): Row {
  return {
    id: "booking-1", is_test_booking: false, affiliate_id: "affiliate-1", affiliate_click_id: null,
    visitor_session_row_id: null, visitor_session_id: null, visitor_id: null, referral_code: "partner",
    guest_total_cents_final: 360_000, guest_total_cents: 360_000, deposit_currency: "USD", deposit_due: 0, deposit_paid: 0,
    status: "transferred", payment_status: "paid", owner_transfer_confirmed_at: "2026-12-01T00:00:00Z",
    disney_confirmation_number: "DVC-1", ...extra,
  };
}

function baseDb(inputBooking: Row, { ready = false, ownerPayout = 272_500 as number | null, existing = [] as Row[] } = {}) {
  return makeDb({
    booking_requests: [inputBooking],
    contracts: [{ booking_request_id: "booking-1", guest_accepted_at: "2026-11-30T00:00:00Z", created_at: "2026-11-30T00:00:00Z", snapshot: { summary: { totalPayableByGuestCents: 360_000, currency: "USD" } } }],
    ready_stays: ready ? [{ id: "ready-1", booking_request_id: "owner-submission-1", sold_booking_request_id: "booking-1", rental_id: "rental-1" }] : [],
    booking_matches: [{ id: "match-1", booking_id: "booking-1", owner_total_cents: ownerPayout }],
    rentals: [{ id: "rental-1", match_id: "match-1", owner_total_cents: ownerPayout, rental_amount_cents: ownerPayout }],
    affiliate_leads: [],
    affiliates: [{ id: "affiliate-1", auth_user_id: "affiliate-user", status: "active", commission_rate: 0.1 }],
    affiliate_conversions: existing,
    affiliate_conversion_events: [],
    rental_milestones: [],
  });
}

describe("affiliate conversion evaluation", () => {
  beforeEach(() => adminClient.mockReset());

  it("calculates Ready Stay service revenue from the locked owner snapshot after transfer", async () => {
    const db = baseDb(booking(), { ready: true });
    adminClient.mockReturnValue(db.client);
    const result = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "ready_stay_transfer" });
    expect(result).toMatchObject({ created: true, eligible: true });
    expect(db.inserted[0]).toMatchObject({ service_revenue_cents: 87_500, guest_accommodation_cents: 360_000, owner_payout_cents: 272_500, commission_amount_usd: 87.5, calculation_basis: "guest_accommodation_cents_minus_locked_owner_payout_cents" });
  });

  it("treats an ordinary full-payment matched booking as matched, not as a Ready Stay", async () => {
    const db = baseDb(booking({ status: "paid_waiting_owner_transfer", owner_transfer_confirmed_at: null }), { ready: false });
    adminClient.mockReturnValue(db.client);
    const result = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "stripe_full_payment" });
    expect(result).toMatchObject({ created: true, eligible: true });
    expect(db.inserted[0]).toMatchObject({ confirmed_event: "confirmation_number_saved", service_revenue_cents: 87_500 });
  });

  it("records missing owner payout for admin review without substituting guest total", async () => {
    const db = baseDb(booking(), { ready: false, ownerPayout: null });
    db.tables.booking_matches = [];
    db.tables.rentals = [];
    adminClient.mockReturnValue(db.client);
    const result = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "owner_match_confirmation" });
    expect(result).toMatchObject({ created: true, eligible: false });
    expect(db.inserted[0]).toMatchObject({ booking_amount_usd: null, commission_amount_usd: null, review_required: true, review_reason: "owner_payout_missing" });
  });

  it("holds a conversion when only the booking-estimate field exists without an accepted contract snapshot", async () => {
    const db = baseDb(booking({ guest_total_cents_final: null, guest_total_cents: 360_000 }));
    db.tables.contracts = [];
    adminClient.mockReturnValue(db.client);
    const result = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "owner_match_confirmation" });
    expect(result).toMatchObject({ created: true, eligible: false, reason: "review_required:accepted_contract_missing" });
    expect(db.inserted[0]).toMatchObject({ guest_accommodation_cents: null, guest_amount_source: null, booking_amount_usd: null, commission_amount_usd: null, review_required: true });
  });

  it("links and holds a conversion when a refund event arrives before conversion creation", async () => {
    const db = baseDb(booking());
    db.tables.affiliate_conversion_events = [{ id: "event-1", booking_request_id: "booking-1", affiliate_conversion_id: null, event_type: "charge.refunded", review_reason: "stripe_refund_requires_manual_review", resolved_at: null }];
    adminClient.mockReturnValue(db.client);
    const result = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "owner_match_confirmation" });
    expect(result).toMatchObject({ created: true, eligible: false, reason: "review_required:stripe_refund_or_dispute_requires_manual_review" });
    expect(db.inserted[0]).toMatchObject({ review_required: true, commission_amount_usd: null });
    expect(db.tables.affiliate_conversion_events[0].affiliate_conversion_id).toBe(db.inserted[0].id);
  });

  it("is idempotent when Ready Stay payment/transfer paths both evaluate the booking", async () => {
    const db = baseDb(booking(), { ready: true });
    adminClient.mockReturnValue(db.client);
    const first = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "ready_stay_transfer" });
    const second = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "stripe_full_payment" });
    expect(first).toMatchObject({ created: true });
    expect(second).toMatchObject({ created: false, eligible: true, reason: "existing" });
    expect(db.inserted).toHaveLength(1);
  });

  it("holds a same-account referral for business-policy review without generating a commission", async () => {
    const db = baseDb(booking({ renter_id: "affiliate-user" }), { ready: false });
    adminClient.mockReturnValue(db.client);
    const result = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "owner_match_confirmation" });
    expect(result).toMatchObject({ created: true, eligible: false, reason: "review_required:self_referral_policy_requires_business_decision" });
    expect(db.inserted[0]).toMatchObject({ service_revenue_cents: 87_500, booking_amount_usd: null, commission_amount_usd: null, review_required: true, review_reason: "self_referral_policy_requires_business_decision" });
  });

  it("recovers when Ready Stay payment arrives before owner transfer", async () => {
    const db = baseDb(booking({ status: "paid_waiting_owner_transfer", owner_transfer_confirmed_at: null }), { ready: true });
    adminClient.mockReturnValue(db.client);
    const early = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "stripe_full_payment" });
    expect(early).toMatchObject({ created: false, reason: "ready_stay_not_transferred" });
    Object.assign(db.tables.booking_requests[0], { status: "transferred", owner_transfer_confirmed_at: "2026-12-02T00:00:00Z" });
    const later = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "ready_stay_transfer" });
    expect(later).toMatchObject({ created: true, eligible: true });
  });

  it("recovers when Ready Stay transfer is recorded before payment", async () => {
    const db = baseDb(booking({ payment_status: "pending" }), { ready: true });
    adminClient.mockReturnValue(db.client);
    const early = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "ready_stay_transfer" });
    expect(early).toMatchObject({ created: false, reason: "ready_stay_not_paid" });
    Object.assign(db.tables.booking_requests[0], { payment_status: "paid" });
    const later = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "stripe_full_payment" });
    expect(later).toMatchObject({ created: true, eligible: true });
  });

  it("does not create a commission after cancellation", async () => {
    const db = baseDb(booking({ status: "cancelled" }), { ready: false });
    adminClient.mockReturnValue(db.client);
    const result = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "owner_match_confirmation" });
    expect(result).toMatchObject({ created: false, reason: "booking_cancelled" });
    expect(db.inserted).toHaveLength(0);
  });
});
