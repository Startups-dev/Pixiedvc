import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  conversion: { id: "conversion-1", booking_request_id: "booking-1", booking_amount_usd: null, commission_amount_usd: null, review_required: true, review_reason: "owner_payout_missing", calculation_basis: null } as Record<string, unknown>,
  events: [] as Array<Record<string, unknown>>,
  tables: {
    booking_requests: [{ id: "booking-1", payment_status: "paid" }],
    ready_stays: [{ booking_request_id: "booking-1", rental_id: "rental-1" }],
    booking_matches: [],
    rentals: [{ id: "rental-1", status: "checked_out" }],
    rental_milestones: [],
  } as Record<string, Array<Record<string, unknown>>>,
  updates: [] as Array<{ table: string; value: Record<string, unknown> }>,
}));

vi.mock("@/lib/supabase-server", () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "admin-1", email: "admin@example.test" } } }) } }),
}));
vi.mock("@/lib/require-admin", () => ({ requireAdminEmail: () => undefined }));
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: () => ({
    from(table: string) {
      let operation = "select";
      let value: Record<string, unknown> = {};
      const query: Record<string, unknown> = {};
      query.select = () => query;
      query.eq = () => query;
      query.is = () => query;
      query.in = () => query;
      query.limit = () => query;
      query.update = (payload: Record<string, unknown>) => { operation = "update"; value = payload; state.updates.push({ table, value }); return query; };
      query.maybeSingle = async () => ({ data: table === "affiliate_conversions" ? state.conversion : state.tables[table]?.[0] ?? null, error: null });
      query.then = (resolve: (result: unknown) => unknown) => Promise.resolve(operation === "update"
        ? { data: null, error: null }
        : { data: table === "affiliate_conversion_events" ? state.events : state.tables[table] ?? [], error: null }).then(resolve);
      return query;
    },
  }),
}));

import { PATCH } from "./route";

function request(body: Record<string, unknown>) {
  return new Request("https://hannadvc.com/api/admin/affiliates/conversions", {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "conversion-1", ...body }),
  });
}

describe("affiliate conversion approval review guards", () => {
  beforeEach(() => {
    state.conversion = { id: "conversion-1", booking_request_id: "booking-1", booking_amount_usd: null, commission_amount_usd: null, review_required: true, review_reason: "owner_payout_missing", calculation_basis: null };
    state.events = [];
    state.tables = {
      booking_requests: [{ id: "booking-1", payment_status: "paid" }],
      ready_stays: [{ booking_request_id: "booking-1", rental_id: "rental-1" }],
      booking_matches: [],
      rentals: [{ id: "rental-1", status: "checked_out" }],
      rental_milestones: [],
    };
    state.updates.length = 0;
  });

  it("keeps self-referrals uncalculated and rejects manual approval or amount entry", async () => {
    state.conversion.review_reason = "self_referral_policy_requires_business_decision";
    const response = await PATCH(request({ status: "approved", booking_amount_usd: 875, review_notes: "synthetic" }));
    expect(response.status).toBe(409);
    expect(state.updates).toHaveLength(0);
  });

  it("requires an explicit documented resolution before approving unresolved refunds or disputes", async () => {
    state.conversion.review_reason = "stripe_refund_requires_manual_review";
    state.events = [{ id: "event-1", event_type: "charge.refunded", resolved_at: null }];
    const response = await PATCH(request({ status: "approved", booking_amount_usd: 875, review_notes: "reviewed" }));
    expect(response.status).toBe(409);
    expect(state.updates).toHaveLength(0);
  });

  it("cannot approve a confirmed booking before full payment and completed stay", async () => {
    state.tables.booking_requests[0].payment_status = "deposit_paid";
    const response = await PATCH(request({ status: "approved" }));
    expect(response.status).toBe(409);
    expect(state.updates).toHaveLength(0);
  });

  it("does not treat a generic completed rental status as completed guest stay without check-out evidence", async () => {
    state.tables.rentals[0].status = "completed";
    const response = await PATCH(request({ status: "approved" }));
    expect(response.status).toBe(409);
    expect(state.updates).toHaveLength(0);
  });

  it("records explicit event resolution with the reviewed service revenue before approval", async () => {
    state.conversion.review_reason = "stripe_refund_requires_manual_review";
    state.events = [{ id: "event-1", event_type: "charge.refunded", resolved_at: null }];
    const response = await PATCH(request({ status: "approved", booking_amount_usd: 800, review_notes: "Synthetic provider data reviewed", review_resolution: "adjusted_service_revenue" }));
    expect(response.status).toBe(200);
    expect(state.updates).toContainEqual(expect.objectContaining({ table: "affiliate_conversions", value: expect.objectContaining({ review_required: false, review_resolution: "adjusted_service_revenue", service_revenue_cents: 80_000 }) }));
    expect(state.updates).toContainEqual(expect.objectContaining({ table: "affiliate_conversion_events", value: expect.objectContaining({ resolution: "adjusted_service_revenue", resolved_by: "admin-1" }) }));
  });
});
