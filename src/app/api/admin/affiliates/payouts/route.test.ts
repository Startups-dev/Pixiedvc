import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  item: { id: "payout-synthetic", status: "pending", conversion_id: "conversion-synthetic", affiliate_id: "affiliate-synthetic", amount_usd: 123.45 } as Record<string, unknown>,
  updates: [] as Array<{ table: string; value: Record<string, unknown> }>,
  notifications: [] as Array<Record<string, unknown>>,
  notificationStatus: "failed" as "sent" | "failed",
  payoutFilters: [] as Array<{ column: string; value: unknown }>,
  payoutItemsCreated: 0,
}));

vi.mock("@/lib/supabase-server", () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "admin-1", email: "admin@example.test" } } }) } }),
}));
vi.mock("@/lib/require-admin", () => ({ requireAdminEmail: () => undefined }));
vi.mock("@/lib/affiliate-emails", () => ({
  sendAffiliatePayoutPaid: vi.fn(async (payload: Record<string, unknown>) => { state.notifications.push(payload); return { status: state.notificationStatus }; }),
}));
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: () => ({
    from(table: string) {
      let operation = "select";
      let value: Record<string, unknown> = {};
      const filters: Array<{ column: string; value: unknown }> = [];
      // Supabase's fluent query builder is dynamically mocked in this test.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const query: any = {
        select: () => query,
        eq: (column: string, filterValue: unknown) => { filters.push({ column, value: filterValue }); if (table === "affiliate_conversions") state.payoutFilters.push({ column, value: filterValue }); return query; },
        gte: () => query,
        lte: () => query,
        is: () => query,
        not: () => query,
        order: () => query,
        limit: () => query,
        insert: (payload: Record<string, unknown> | Array<Record<string, unknown>>) => { operation = "insert"; value = Array.isArray(payload) ? (payload[0] ?? {}) : payload; if (table === "affiliate_payout_items") state.payoutItemsCreated += Array.isArray(payload) ? payload.length : 1; return query; },
        single: async () => ({ data: { id: "payout-run-synthetic", period_start: "2026-12-01", period_end: "2026-12-31", status: value.status ?? "draft" }, error: null }),
        maybeSingle: async () => ({
          data: table === "affiliate_payout_items" ? state.item
            : table === "affiliates" ? { id: "affiliate-synthetic", auth_user_id: "affiliate-user", display_name: "Synthetic Affiliate", email: "synthetic-affiliate@example.test" }
              : table === "support_conversations" ? { id: "affiliate-conversation" } : null,
          error: null,
        }),
        update: (payload: Record<string, unknown>) => { operation = "update"; value = payload; state.updates.push({ table, value }); if (table === "affiliate_payout_items") Object.assign(state.item, payload); return query; },
        then: (resolve: (result: unknown) => unknown) => {
          const rows = table === "affiliate_conversions"
            ? [{ id: "review-conversion", status: "approved", review_required: true, commission_amount_usd: 131.25 }].filter((row) => filters.every((filter) => row[filter.column as keyof typeof row] === filter.value))
            : [];
          return Promise.resolve(operation === "update" ? { error: null } : operation === "insert" ? { data: value, error: null } : { data: rows, error: null }).then(resolve);
        },
      };
      return query;
    },
  }),
}));

import { PATCH, POST } from "./route";

function request() {
  return new Request("https://hannadvc.com/api/admin/affiliates/payouts", {
    method: "PATCH", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "mark_item_paid", item_id: "payout-synthetic" }),
  });
}

describe("affiliate paid-payout notifications", () => {
  beforeEach(() => {
    state.item = { id: "payout-synthetic", status: "pending", conversion_id: "conversion-synthetic", affiliate_id: "affiliate-synthetic", amount_usd: 123.45 };
    state.updates.length = 0;
    state.notifications.length = 0;
    state.notificationStatus = "failed";
    state.payoutFilters.length = 0;
    state.payoutItemsCreated = 0;
  });

  it("notifies only after the recorded payout is marked paid and prevents duplicate action sends", async () => {
    const first = await PATCH(request());
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ ok: true, payoutNotification: "failed" });
    expect(state.item.status).toBe("paid");
    expect(state.notifications[0]).toMatchObject({ amountUsd: 123.45, payoutItemId: "payout-synthetic" });

    const repeated = await PATCH(request());
    expect(repeated.status).toBe(200);
    expect(await repeated.json()).toMatchObject({ ok: true, deduplicated: true });
    expect(state.notifications).toHaveLength(1);
  });

  it("excludes unresolved conversions from generated payout runs", async () => {
    const response = await POST(new Request("https://hannadvc.com/api/admin/affiliates/payouts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ period_start: "2026-12-01", period_end: "2026-12-31" }),
    }));

    expect(response.status).toBe(200);
    expect(state.payoutFilters).toContainEqual({ column: "review_required", value: false });
    expect(state.payoutItemsCreated).toBe(0);
    expect(await response.json()).toMatchObject({ ok: true, conversion_count: 0 });
  });
});
