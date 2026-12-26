import { describe, expect, it } from "vitest";

import { ensureAffiliateConversionForBooking } from "@/lib/affiliate-conversions";
import { commissionRateForAffiliate } from "@/lib/affiliate-commissions";

type Row = Record<string, unknown>;

function fixture(overrides: {
  source?: string;
  tier?: string;
  storedRate?: number;
  guest?: number | null;
  guestTotal?: number | null;
  finalSnapshot?: boolean;
  rentalOwner?: number | null;
  rentalAmount?: number | null;
  matchOwner?: number | null;
  matchId?: string | null;
  matchBooking?: string | null;
  rentalBooking?: string | null;
  readyStay?: Row | null;
  termsSnapshot?: Row | null;
  paymentStatus?: string;
  existing?: Row | null;
} = {}) {
  const bookingId = "booking-1";
  const data: Record<string, Row | null> = {
    booking_requests: {
      id: bookingId,
      is_test_booking: false,
      affiliate_id: "affiliate-1",
      affiliate_click_id: null,
      visitor_session_row_id: null,
      visitor_session_id: null,
      visitor_id: null,
      referral_code: null,
      guest_total_cents_final: overrides.finalSnapshot === false ? null : overrides.guest === undefined ? 144000 : overrides.guest,
      guest_total_cents: overrides.guestTotal === undefined ? 144000 : overrides.guestTotal,
      est_cash: 500,
      deposit_due: 0,
      deposit_paid: 0,
      status: overrides.source === "ready_stay_transfer" ? "transferred" : "confirmed",
      payment_status: overrides.paymentStatus ?? "paid",
      owner_transfer_confirmed_at: "2026-12-01T00:00:00.000Z",
      disney_confirmation_number: "DVC-TEST-1",
      affiliate_commission_terms_snapshot: overrides.termsSnapshot ?? null,
    },
    affiliate: { id: "affiliate-1", status: "active", tier: overrides.tier ?? "elite", commission_rate: overrides.storedRate ?? 0.08 },
    rental: {
      id: "rental-1",
      booking_request_id: overrides.rentalBooking === undefined ? bookingId : overrides.rentalBooking,
      match_id: overrides.matchId ?? null,
      dvc_confirmation_number: "DVC-TEST-1",
      status: "booked",
      owner_total_cents: overrides.rentalOwner === undefined ? 120000 : overrides.rentalOwner,
      rental_amount_cents: overrides.rentalAmount === undefined ? 120000 : overrides.rentalAmount,
    },
    match: { id: overrides.matchId ?? "match-1", booking_id: overrides.matchBooking ?? bookingId, owner_total_cents: overrides.matchOwner === undefined ? 120000 : overrides.matchOwner },
    ready_stay: overrides.readyStay ?? (overrides.source === "ready_stay_transfer" ? { id: "ready-stay-1", rental_id: "rental-1", booking_request_id: bookingId, sold_booking_request_id: bookingId } : null),
    existing: overrides.existing ?? null,
  };
  const writes: Array<{ table: string; operation: string; value: Row }> = [];
  const conversions = { row: data.existing };

  const client = {
    from(table: string) {
      let operation = "select";
      let payload: Row = {};
      // Supabase's fluent query builder is intentionally stubbed for these writer tests.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const query: any = {
        select: () => query,
        eq: () => query,
        or: () => query,
        order: () => query,
        limit: () => query,
        in: () => query,
        update: (value: Row) => { operation = "update"; payload = value; return query; },
        insert: (value: Row) => { operation = "insert"; payload = value; return query; },
        maybeSingle: async () => {
          if (table === "booking_requests") return { data: data.booking_requests, error: null };
          if (table === "affiliate_leads") return { data: null, error: null };
          if (table === "affiliates") return { data: data.affiliate, error: null };
          if (table === "rentals") return { data: data.rental, error: null };
          if (table === "booking_matches") return { data: data.match, error: null };
          if (table === "affiliate_conversions") return { data: conversions.row, error: null };
          if (table === "rental_milestones") return { data: null, error: null };
          if (table === "ready_stays") return { data: data.ready_stay, error: null };
          return { data: null, error: null };
        },
        single: async () => {
          if (operation === "insert") {
            const inserted = { ...payload, id: "conversion-1" };
            writes.push({ table, operation, value: payload });
            conversions.row = inserted;
            return { data: { id: inserted.id }, error: null };
          }
          return { data: null, error: null };
        },
        then: (resolve: (result: unknown) => unknown) => {
          if (table === "rental_milestones") return Promise.resolve({ data: [], error: null }).then(resolve);
          if (table === "ready_stays") return Promise.resolve({ data: data.ready_stay ? [data.ready_stay] : [], error: null }).then(resolve);
          if (table === "payments" || table === "transactions") return Promise.resolve({ data: [], error: null }).then(resolve);
          if (operation === "update") {
            writes.push({ table, operation, value: payload });
            if (table === "affiliate_conversions" && conversions.row) Object.assign(conversions.row, payload);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve);
        },
      };
      return query;
    },
  };
  return { client, writes, conversions };
}

describe("affiliate conversion writer service-revenue basis", () => {
  it("writes a Ready Stay using the final guest amount and locked rental payout", async () => {
    const f = fixture({ source: "ready_stay_transfer", tier: "elite", guest: 144000, rentalOwner: 120000 });
    const result = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "ready_stay_transfer", rentalId: "rental-1", client: f.client as never });
    expect(result).toMatchObject({ created: true, eligible: true });
    expect(f.writes[0].value).toMatchObject({ booking_amount_usd: 1440, owner_payout_usd: 1200, owner_payout_source: "rentals.owner_total_cents", service_revenue_usd: 240, commission_rate: 0.15, commission_amount_usd: 36, review_required: false });
  });

  it("uses the snapshotted fixed offer for the exact attributed Ready Stay without stacking the tier rate", async () => {
    const terms = { kind: "fixed_ready_stay", arrangement_id: "11111111-1111-4111-8111-111111111111", affiliate_id: "affiliate-1", ready_stay_id: "ready-stay-1", currency: "USD", fixed_commission_cents: 6000, payout_milestone: "actual_check_in", snapshotted_at: "2026-12-25T00:00:00.000Z" };
    const f = fixture({ source: "ready_stay_transfer", tier: "elite", storedRate: 0.08, guest: 144000, rentalOwner: 120000, termsSnapshot: terms });
    const result = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "ready_stay_transfer", rentalId: "rental-1", client: f.client as never });
    expect(result).toMatchObject({ created: true, eligible: true });
    expect(f.writes[0].value).toMatchObject({ commission_method: "fixed_ready_stay", fixed_commission_cents: 6000, commission_rate: null, commission_amount_usd: 60, commission_terms_snapshot: terms, commission_check_in_verified_at: null });
  });

  it("does not create a payable conversion while the Ready Stay payment is incomplete", async () => {
    const terms = { kind: "fixed_ready_stay", arrangement_id: "11111111-1111-4111-8111-111111111111", affiliate_id: "affiliate-1", ready_stay_id: "ready-stay-1", currency: "USD", fixed_commission_cents: 6000, payout_milestone: "actual_check_in" };
    const f = fixture({ source: "ready_stay_transfer", termsSnapshot: terms, paymentStatus: "pending" });
    const result = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "ready_stay_transfer", rentalId: "rental-1", client: f.client as never });
    expect(result).toMatchObject({ created: false, eligible: false, reason: "ready_stay_not_paid" });
    expect(f.writes).toHaveLength(0);
  });

  it("keeps the tier rate for another listing and refuses an offer snapshotted for a different affiliate", async () => {
    const standard = fixture({ source: "ready_stay_transfer", tier: "elite", guest: 144000, rentalOwner: 120000 });
    await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "ready_stay_transfer", rentalId: "rental-1", client: standard.client as never });
    expect(standard.writes[0].value).toMatchObject({ commission_method: "service_revenue_percentage", commission_rate: 0.15, commission_amount_usd: 36 });

    const wrongAffiliate = fixture({ source: "ready_stay_transfer", termsSnapshot: { kind: "fixed_ready_stay", arrangement_id: "11111111-1111-4111-8111-111111111111", affiliate_id: "affiliate-other", ready_stay_id: "ready-stay-1", currency: "USD", fixed_commission_cents: 6000, payout_milestone: "actual_check_in" } });
    const held = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "ready_stay_transfer", rentalId: "rental-1", client: wrongAffiliate.client as never });
    expect(held).toMatchObject({ eligible: false, reason: "ready_stay_commission_snapshot_invalid" });
    expect(wrongAffiliate.writes[0].value).toMatchObject({ review_required: true });
  });

  it("uses the committed guest_total_cents only when no final snapshot exists", async () => {
    const f = fixture({ tier: "elite", finalSnapshot: false, guestTotal: 360000, rentalOwner: 272500, rentalAmount: 272500, matchId: "match-1", matchOwner: 272500 });
    const result = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "owner_match_confirmation", rentalId: "rental-1", client: f.client as never });
    expect(result.created).toBe(true);
    expect(f.writes[0].value).toMatchObject({ booking_amount_usd: 3600, booking_amount_source: "guest_total_cents", service_revenue_usd: 875, commission_amount_usd: 131.25 });
  });

  it("writes a matched stay with the locked rental payout and tier rates", async () => {
    for (const [tier, storedRate, rate, expected] of [["partner", 0.06, 0.1, 24], ["verified partner", 0.07, 0.125, 30], ["elite", 0.08, 0.15, 36]] as const) {
      const f = fixture({ tier, storedRate, guest: 144000, rentalOwner: 120000, matchOwner: 120000, matchId: "match-1" });
      const result = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "owner_match_confirmation", rentalId: "rental-1", client: f.client as never });
      expect(result.created).toBe(true);
      expect(f.writes[0].value).toMatchObject({ service_revenue_usd: 240, commission_rate: rate, commission_amount_usd: expected });
    }
  });

  it("uses the linked booking match payout when rental payout snapshots are absent", async () => {
    const f = fixture({ tier: "elite", guest: 360000, rentalOwner: null, rentalAmount: null, matchOwner: 272500, matchId: "match-1" });
    const result = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "owner_match_confirmation", rentalId: "rental-1", client: f.client as never });
    expect(result.created).toBe(true);
    expect(f.writes[0].value).toMatchObject({ owner_payout_usd: 2725, owner_payout_source: "booking_matches.owner_total_cents", service_revenue_usd: 875, commission_rate: 0.15, commission_amount_usd: 131.25 });
  });

  it("calculates the $875 spread at Partner and Verified Partner tier rates", async () => {
    for (const [tier, storedRate, expected] of [["partner", 0.06, 87.5], ["verified partner", 0.07, 109.38]] as const) {
      const f = fixture({ tier, storedRate, guest: 360000, rentalOwner: 272500, rentalAmount: 272500, matchId: "match-1", matchOwner: 272500 });
      const result = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "owner_match_confirmation", rentalId: "rental-1", client: f.client as never });
      expect(result.created).toBe(true);
      expect(f.writes[0].value).toMatchObject({ service_revenue_usd: 875, commission_rate: tier === "partner" ? 0.1 : 0.125, commission_amount_usd: expected });
    }
  });

  it("persists a conflict as a review item and resolves it on retry without duplication", async () => {
    const f = fixture({ tier: "elite", guest: 144000, rentalOwner: 120000, rentalAmount: 119000, matchId: "match-1" });
    const held = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "owner_match_confirmation", rentalId: "rental-1", client: f.client as never });
    expect(held).toMatchObject({ created: true, eligible: false, reason: "owner_payout_conflict" });
    expect(f.writes[0].value).toMatchObject({ review_required: true, review_reason: "owner_payout_conflict", commission_amount_usd: null, status: "pending" });
    f.conversions.row = { ...f.writes[0].value, id: "conversion-1" };
    // Re-evaluation below uses a clean resolved fixture with the existing hold.
    const resolved = fixture({ existing: { ...f.conversions.row }, tier: "elite", guest: 144000, rentalOwner: 120000, rentalAmount: 120000, matchId: "match-1" });
    const retry = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "owner_match_confirmation", rentalId: "rental-1", client: resolved.client as never });
    expect(retry).toMatchObject({ created: false, eligible: true, reason: "updated_existing" });
    expect(resolved.writes).toHaveLength(1);
    expect(resolved.writes[0].value).toMatchObject({ review_required: false, review_reason: null, service_revenue_usd: 240, commission_amount_usd: 36 });
  });

  it("holds mismatched booking/rental relationships and rental/match payout conflicts", async () => {
    const mismatch = fixture({ matchBooking: "another-booking", matchId: "match-1" });
    const mismatchResult = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "owner_match_confirmation", rentalId: "rental-1", client: mismatch.client as never });
    expect(mismatchResult.reason).toBe("booking_match_link_conflict");

    const conflict = fixture({ rentalOwner: 120000, rentalAmount: 120000, matchOwner: 119000, matchId: "match-1" });
    const conflictResult = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "owner_match_confirmation", rentalId: "rental-1", client: conflict.client as never });
    expect(conflictResult.reason).toBe("owner_payout_conflict");
  });

  it("holds missing final amount and unknown tier persistently", async () => {
    for (const [overrides, reason] of [[{ guest: null, guestTotal: null, matchId: "match-1", matchOwner: 120000 }, "final_guest_accommodation_amount_missing"], [{ tier: "custom", matchId: "match-1", matchOwner: 120000 }, "affiliate_tier_or_rate_override_requires_review"], [{ tier: "elite", storedRate: 0.12, matchId: "match-1", matchOwner: 120000 }, "affiliate_tier_or_rate_override_requires_review"]] as const) {
      const f = fixture(overrides);
      const result = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "owner_match_confirmation", rentalId: "rental-1", client: f.client as never });
      expect(result.eligible).toBe(false);
      expect(f.writes[0].value).toMatchObject({ review_required: true, review_reason: reason, commission_amount_usd: null });
    }
  });

  it("persists a missing owner payout and repeated evaluation keeps one review conversion", async () => {
    const f = fixture({ tier: "elite", rentalOwner: null, rentalAmount: null, matchId: "match-1", matchOwner: null });
    const first = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "owner_match_confirmation", rentalId: "rental-1", client: f.client as never });
    const second = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "owner_match_confirmation", rentalId: "rental-1", client: f.client as never });
    expect(first).toMatchObject({ created: true, eligible: false, reason: "owner_payout_missing" });
    expect(second).toMatchObject({ created: false, eligible: false, reason: "owner_payout_missing" });
    expect(f.writes.filter((write) => write.operation === "insert")).toHaveLength(1);
    expect(f.writes[0].value).toMatchObject({ review_required: true, commission_amount_usd: null });
  });

  it("allows the legacy Elite 0.08 record to create new 15%-of-spread conversions", () => {
    expect(commissionRateForAffiliate("elite", 0.08)).toBe(0.15);
  });

  it("does not duplicate or rewrite an existing non-review conversion", async () => {
    const historic = { id: "conversion-old", status: "approved", review_required: false, booking_amount_usd: 1440, commission_rate: 0.08, commission_amount_usd: 115.2 };
    const f = fixture({ existing: historic, tier: "elite" });
    const result = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "owner_match_confirmation", rentalId: "rental-1", client: f.client as never });
    expect(result).toMatchObject({ created: false, reason: "existing" });
    expect(f.writes).toHaveLength(0);
    expect(f.conversions.row).toEqual(historic);
  });

  it("does not re-rate a legacy pending conversion even when new inputs are available", async () => {
    const legacyPending = { id: "legacy-pending", status: "pending", review_required: true, review_reason: "legacy_service_revenue_basis_missing", booking_amount_usd: 1440, commission_rate: 0.08, commission_amount_usd: 115.2 };
    const f = fixture({ existing: legacyPending, tier: "elite" });
    const result = await ensureAffiliateConversionForBooking({ bookingRequestId: "booking-1", source: "owner_match_confirmation", rentalId: "rental-1", client: f.client as never });
    expect(result).toMatchObject({ created: false, reason: "existing" });
    expect(f.writes).toHaveLength(0);
    expect(f.conversions.row).toEqual(legacyPending);
  });
});
