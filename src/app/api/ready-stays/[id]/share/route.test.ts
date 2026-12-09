import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "./route";

let stay: Record<string, unknown> | null;
let queryError = false;

vi.mock("@/lib/supabase-server", () => ({ createSupabaseServerClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: vi.fn(() => ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: stay, error: queryError ? { message: "db failure" } : null }) }),
      }),
    }),
  })),
}));

describe("GET /api/ready-stays/[id]/share", () => {
  beforeEach(() => {
    queryError = false;
    stay = {
      id: "stay-1", status: "active", verification_status: "approved", is_test_listing: false,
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
    const response = await GET(new Request("https://hannadvc.com"), { params: { id: "stay-1" } });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(body).toMatchObject({
      id: "stay-1", resortName: "Saratoga Springs", roomType: "Deluxe Studio - Preferred View",
      points: 26, guestPricePerPointCents: 3000, guestTotalCents: 78000, href: "/ready-stays/stay-1",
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
    const response = await GET(new Request("https://hannadvc.com"), { params: { id: "stay-1" } });
    expect(response.status).toBe(409);
  });

  it("does not return private fields or data when the listing is missing", async () => {
    stay = null;
    const response = await GET(new Request("https://hannadvc.com"), { params: { id: "missing" } });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Ready Stay not found." });
  });
});
