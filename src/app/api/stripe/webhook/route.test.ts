import { createHmac } from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getDb } = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: getDb }));
vi.mock("@/lib/email", () => ({ sendReadyStayBookingPackageToOwner: vi.fn() }));
vi.mock("@/lib/app-url", () => ({ getAppUrl: () => "https://hannadvc.com" }));
vi.mock("@/lib/ready-stays/owner-payout", () => ({ lockReadyStayOwnerPayout: vi.fn() }));

import { POST } from "./route";

function makeDb() {
  const changes: Record<string, unknown>[] = [];
  const client = {
    from(table: string) {
      let update: Record<string, unknown> | null = null;
      const query: Record<string, unknown> = {};
      query.select = () => query;
      query.eq = () => query;
      query.in = () => query;
      query.not = () => query;
      query.limit = () => query;
      query.maybeSingle = async () => table === "transactions"
        ? { data: { booking_request_id: "11111111-1111-4111-8111-111111111111" }, error: null }
        : { data: { id: "conversion-1", review_required: false }, error: null };
      query.update = (value: Record<string, unknown>) => { update = value; return query; };
      query.upsert = async (value: Record<string, unknown>, options: unknown) => {
        changes.push({ table, ...value, options });
        return { error: null };
      };
      query.then = (resolve: (result: unknown) => unknown) => {
        if (update) changes.push({ table, ...update });
        return resolve({ error: null });
      };
      return query;
    },
  };
  return { client, changes };
}

function signedRequest(event: Record<string, unknown>) {
  const secret = "synthetic-stripe-secret";
  const payload = JSON.stringify(event);
  const timestamp = "1766280000";
  const signature = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex");
  return new Request("https://hannadvc.com/api/stripe/webhook", {
    method: "POST",
    headers: { "stripe-signature": `t=${timestamp},v1=${signature}` },
    body: payload,
  });
}

describe("Stripe affiliate refund/dispute review handling", () => {
  beforeEach(() => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "synthetic-stripe-secret");
    vi.stubEnv("STRIPE_SECRET_KEY", "synthetic-stripe-key");
    vi.stubEnv("NODE_ENV", "test");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ metadata: {} }) }));
  });

  it("flags an attributed conversion and records a stable review event without reversing money", async () => {
    const db = makeDb();
    getDb.mockReturnValue(db.client);
    const response = await POST(signedRequest({ id: "evt_refund_1", type: "charge.refunded", data: { object: { id: "ch_1", payment_intent: "pi_1" } } }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ reviewRequired: true, linked: true });
    expect(db.changes).toContainEqual(expect.objectContaining({ table: "affiliate_conversions", review_required: true, review_reason: "stripe_refund_requires_manual_review" }));
    expect(db.changes).toContainEqual(expect.objectContaining({ table: "affiliate_conversion_events", provider_event_id: "evt_refund_1", event_type: "charge.refunded" }));
  });

  it("resolves refund booking attribution from PaymentIntent metadata when the charge has none", async () => {
    const db = makeDb();
    getDb.mockReturnValue(db.client);
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      json: async () => ({ metadata: { booking_request_id: "22222222-2222-4222-8222-222222222222" } }),
    } as Response);

    const response = await POST(signedRequest({
      id: "evt_refund_payment_intent_metadata",
      type: "charge.refunded",
      data: { object: { id: "ch_2", payment_intent: "pi_2" } },
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ reviewRequired: true, linked: true });
    expect(db.changes).toContainEqual(expect.objectContaining({
      table: "affiliate_conversion_events",
      provider_event_id: "evt_refund_payment_intent_metadata",
      booking_request_id: "22222222-2222-4222-8222-222222222222",
    }));
  });
});
