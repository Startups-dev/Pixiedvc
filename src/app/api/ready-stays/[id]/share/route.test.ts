import { beforeEach, describe, expect, it, vi } from "vitest";

import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { GET } from "./route";

let stay: Record<string, unknown> | null;
let queryError = false;
let affiliate: Record<string, unknown> | null;
const resolveAffiliateMock = vi.fn(async (...args: unknown[]) => {
  void args;
  return { data: [{ affiliate_id: "affiliate-1" }], error: null };
});
const getUserMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/supabase-server", () => ({ createSupabaseServerClient: vi.fn(async () => ({ auth: { getUser: getUserMock } })) }));
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: vi.fn(() => ({
    from: (table: string) => {
      const query: Record<string, unknown> = {};
      query.select = () => query;
      query.eq = () => query;
      query.maybeSingle = async () => ({ data: table === "affiliates" ? affiliate : stay, error: queryError ? { message: "db failure" } : null });
      return query;
    },
  rpc: (...args: unknown[]) => resolveAffiliateMock(...args),
  })),
}));

describe("GET /api/ready-stays/[id]/share", () => {
  beforeEach(() => {
    queryError = false;
    affiliate = null;
    getUserMock.mockReset().mockResolvedValue({ data: { user: null } });
    resolveAffiliateMock.mockClear();
    vi.mocked(createSupabaseServerClient).mockClear();
    vi.mocked(getSupabaseAdminClient).mockClear();
    stay = {
      id: "11111111-1111-4111-8111-111111111111", status: "active", verification_status: "approved", is_test_listing: false,
      is_visible_publicly: true, slug: "saratoga-stay", title: "Saratoga stay", image_url: "/listing.png",
      check_in: "2027-01-18", check_out: "2027-01-20", room_type: "Deluxe Studio - Preferred View",
      expires_at: null, locked_until: null, sold_booking_request_id: null,
      guest_price_per_point_cents: 3000, points: 26,
      owner: { owners: [{ lifecycle_status: "active" }] },
      resorts: { name: "Saratoga Springs", slug: "saratoga-springs", calculator_code: "SSR" },
      owner_id: "private-owner-id", owner_price_per_point_cents: 2300,
      founding_bonus_per_point_cents: 200, reservation_proof_uploaded_at: "private-proof",
    };
  });

  it("serves only guest-facing data to anonymous visitors after current public eligibility checks", async () => {
    const response = await GET(new Request("https://hannadvc.com"), { params: { id: "11111111-1111-4111-8111-111111111111" } });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(body).toMatchObject({
      id: "11111111-1111-4111-8111-111111111111", resortName: "Saratoga Springs", roomType: "Deluxe Studio - Preferred View",
      points: 26, guestPricePerPointCents: 3000, guestTotalCents: 78000, href: "/ready-stays/11111111-1111-4111-8111-111111111111",
    });
    expect(JSON.stringify(body)).not.toMatch(/owner|bonus|payout|proof|reservation/i);
  });

  it.each([
    { status: "sold" },
    { sold_booking_request_id: "booking-1" },
    { check_out: "2020-01-01" },
    { expires_at: new Date(Date.now() - 60_000).toISOString() },
    { locked_until: new Date(Date.now() + 60_000).toISOString() },
    { verification_status: "proof_uploaded" },
    { is_test_listing: true },
    { status: "test", is_visible_publicly: false },
  ])("rejects a listing that is no longer publicly shareable: %o", async (patch) => {
    stay = { ...stay, ...patch };
    const response = await GET(new Request("https://hannadvc.com"), { params: { id: "11111111-1111-4111-8111-111111111111" } });
    expect(response.status).toBe(409);
  });

  it("returns a generic 400 for a malformed ID before creating a database client", async () => {
    const response = await GET(new Request("https://hannadvc.com"), { params: { id: "not-a-valid-listing" } });

    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual({ error: "Invalid Ready Stay ID." });
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
    expect(getSupabaseAdminClient).not.toHaveBeenCalled();
  });

  it("does not return private fields or data when the listing is missing", async () => {
    stay = null;
    const response = await GET(new Request("https://hannadvc.com"), { params: { id: "22222222-2222-4222-8222-222222222222" } });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Ready Stay not found." });
  });

  it("returns a validated tracked deep link when the current URL explicitly carries a referral", async () => {
    const response = await GET(new Request("https://hannadvc.com/api/ready-stays/id/share?ref=partner"), { params: { id: "11111111-1111-4111-8111-111111111111" } });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.href).toBe("/go/partner?to=%2Fready-stays%2F11111111-1111-4111-8111-111111111111");
    expect(resolveAffiliateMock).toHaveBeenCalledWith("resolve_affiliate", { slug_or_code: "partner" });
  });

  it("uses the signed-in active affiliate's own slug instead of a visitor's page referral", async () => {
    getUserMock.mockResolvedValue({ data: { user: { id: "affiliate-user" } } });
    affiliate = { slug: "my-partner", status: "active" };
    const response = await GET(new Request("https://hannadvc.com/api/ready-stays/id/share?ref=original-partner"), { params: { id: "11111111-1111-4111-8111-111111111111" } });
    const body = await response.json();
    expect(body.href).toBe("/go/my-partner?to=%2Fready-stays%2F11111111-1111-4111-8111-111111111111");
  });
});
