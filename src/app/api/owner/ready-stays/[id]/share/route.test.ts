import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "./route";

let authUserId = "owner-user-1";
let ownerRow: Record<string, unknown> | null;
let stayRow: Record<string, unknown> | null;

vi.mock("@/lib/supabase-server", () => ({
  createSupabaseServerClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: { id: authUserId } } }) } })),
}));

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: vi.fn(() => ({
    from: (table: string) => {
      const filters: Array<[string, string]> = [];
      const query: Record<string, unknown> = {};
      query.select = () => query;
      query.eq = (column: string, value: string) => { filters.push([column, value]); return query; };
      query.maybeSingle = async () => {
        if (table === "owners") {
          const [column, value] = filters[0] ?? [];
          return { data: column === "user_id" ? (value === ownerRow?.user_id ? ownerRow : null) : (value === ownerRow?.id ? ownerRow : null), error: null };
        }
        if (table === "affiliates") return { data: null, error: null };
        return { data: filters.some(([, value]) => value === stayRow?.id) ? stayRow : null, error: null };
      };
      return query;
    },
  })),
}));

describe("GET /api/owner/ready-stays/[id]/share", () => {
  beforeEach(() => {
    authUserId = "owner-user-1";
    ownerRow = { id: "owner-record-1", user_id: "owner-user-1", lifecycle_status: "active" };
    stayRow = {
      id: "stay-1", owner_id: "owner-record-1", status: "active", verification_status: "approved",
      is_test_listing: false, is_visible_publicly: true, slug: "stay-1", title: "Ready Stay",
      image_url: "/listing.png", check_out: "2027-01-20", check_in: "2027-01-18", room_type: "Deluxe Studio - Preferred View", expires_at: null,
      locked_until: null, guest_price_per_point_cents: 3000, points: 26,
      resorts: { name: "Saratoga Springs", slug: "saratoga-springs", calculator_code: "SSR" },
    };
  });

  it("returns current public guest-price data to the listing owner without cache", async () => {
    const response = await GET(new Request("http://localhost"), { params: { id: "stay-1" } });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toMatchObject({
      resortName: "Saratoga Springs", guestPricePerPointCents: 3000,
      guestTotalCents: 78000, href: "/ready-stays/stay-1",
      roomType: "Deluxe Studio - Preferred View",
      imageUrl: expect.stringMatching(/\/storage\/v1\/object\/public\/resorts\/saratoga-springs-resort\/SSR1\.png$/),
    });
  });

  it("leaves the room/view blank when the authoritative listing value is missing", async () => {
    stayRow = { ...stayRow, room_type: null };
    const response = await GET(new Request("http://localhost"), { params: { id: "stay-1" } });
    expect(await response.json()).toMatchObject({ roomType: null });
  });

  it.each([
    { status: "booked" },
    { status: "active", sold_booking_request_id: "booking-1" },
    { status: "active", check_out: "2020-01-01" },
  ])("refuses a listing that became sold, expired, or otherwise unpublished", async (updates) => {
    stayRow = { ...stayRow, ...updates };
    const response = await GET(new Request("http://localhost"), { params: { id: "stay-1" } });
    expect(response.status).toBe(409);
  });

  it("does not disclose another owner's listing", async () => {
    authUserId = "different-owner";
    const response = await GET(new Request("http://localhost"), { params: { id: "stay-1" } });
    expect(response.status).toBe(403);
  });
});
