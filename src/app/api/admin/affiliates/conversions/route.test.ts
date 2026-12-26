import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  current: { id: "conversion-1", booking_request_id: "booking-1", review_required: true, service_revenue_usd: null, commission_amount_usd: null } as Record<string, unknown>,
  updateCalls: 0,
}));

vi.mock("@/lib/supabase-server", () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "admin-1", email: "admin@example.test" } } }) } }),
}));
vi.mock("@/lib/require-admin", () => ({ requireAdminEmail: () => undefined }));
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: () => ({
    from: () => {
      let operation = "select";
      // Supabase's fluent query builder is stubbed for this route guard test.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const query: any = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: state.current, error: null }),
        update: () => { operation = "update"; return query; },
        then: (resolve: (result: unknown) => unknown) => Promise.resolve(operation === "update" ? (state.updateCalls++, { error: null }) : { error: null }).then(resolve),
      };
      return query;
    },
  }),
}));

import { PATCH } from "./route";

function request(status: string) {
  return new Request("https://hannadvc.com/api/admin/affiliates/conversions", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: "conversion-1", status }),
  });
}

describe("affiliate conversion approval review guard", () => {
  beforeEach(() => {
    state.current = { id: "conversion-1", booking_request_id: "booking-1", review_required: true, service_revenue_usd: null, commission_amount_usd: null };
    state.updateCalls = 0;
  });

  it("blocks an unresolved review conversion from approval", async () => {
    const response = await PATCH(request("approved"));
    expect(response.status).toBe(409);
    expect(state.updateCalls).toBe(0);
  });

  it("allows an explicitly resolved conversion to be approved", async () => {
    state.current = { id: "conversion-1", review_required: false, service_revenue_usd: 875, commission_amount_usd: 131.25 };
    const response = await PATCH(request("approved"));
    expect(response.status).toBe(200);
    expect(state.updateCalls).toBe(1);
  });

  it("blocks a fixed Ready Stay commission until an admin has verified actual check-in", async () => {
    state.current = { id: "conversion-1", booking_request_id: "booking-1", review_required: false, service_revenue_usd: 240, commission_amount_usd: 60, commission_method: "fixed_ready_stay", commission_check_in_verified_at: null, payout_hold_reason: null };
    const response = await PATCH(request("approved"));
    expect(response.status).toBe(409);
    expect(state.updateCalls).toBe(0);
  });

  it("blocks a fixed Ready Stay commission while a refund or dispute hold is unresolved", async () => {
    state.current = { id: "conversion-1", booking_request_id: "booking-1", review_required: false, service_revenue_usd: 240, commission_amount_usd: 60, commission_method: "fixed_ready_stay", commission_check_in_verified_at: "2027-01-18T15:00:00.000Z", payout_hold_reason: "dispute review" };
    const response = await PATCH(request("approved"));
    expect(response.status).toBe(409);
    expect(state.updateCalls).toBe(0);
  });
});
