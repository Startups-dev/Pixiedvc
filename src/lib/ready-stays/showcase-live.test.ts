import { beforeEach, describe, expect, it, vi } from "vitest";

import { createSupabaseServerClient } from "@/lib/supabase-server";
import { getSearchReadyStaysShowcase } from "@/lib/ready-stays/showcase-live";

vi.mock("@/lib/supabase-server", () => ({
  createSupabaseServerClient: vi.fn(),
}));
vi.mock("@/lib/ready-stays/showcase-config", () => ({
  READY_STAYS_SHOWCASE_FLAGS: {
    enableHomeReadyStays: true,
    enableResortReadyStays: true,
    enableSearchReadyStays: true,
    enableReadyStaysLiveData: false,
    enableReadyStaysAdmin: false,
    enableReadyStaysAdminPurge: false,
  },
}));

function dateFromToday(days: number) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function makeRow(overrides: Record<string, unknown> = {}) {
  const checkIn = dateFromToday(40);
  const checkOut = dateFromToday(42);
  return {
    id: "6e7f9d13-7c6d-47c6-8914-a5941ea7685d",
    status: "active",
    slug: "current-resort-stay",
    title: "Current resort stay",
    short_description: null,
    created_at: new Date().toISOString(),
    check_in: checkIn,
    check_out: checkOut,
    points: 26,
    guest_price_per_point_cents: 3000,
    original_guest_price_per_point_cents: null,
    price_reduced_at: null,
    image_url: "https://images.example.test/resort.jpg",
    badge: null,
    cta_label: null,
    href: null,
    featured: true,
    priority: 1,
    sort_override: null,
    sleeps: 4,
    expires_at: null,
    locked_until: null,
    verification_status: "approved",
    is_test_listing: false,
    is_visible_publicly: true,
    test_guest_total_cents: null,
    owner: { owners: { lifecycle_status: "active" } },
    resorts: { name: "Current Resort", slug: "current-resort" },
    ...overrides,
  };
}

function mockInventory(rows: unknown[], error: unknown = null) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    then: (resolve: (value: { data: unknown[]; error: unknown }) => unknown) =>
      Promise.resolve({ data: rows, error }).then(resolve),
  };
  const client = { from: vi.fn().mockReturnValue(query) };
  vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
  return { client, query };
}

describe("public Ready Stay search showcase", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses current live inventory with the live-data flag off and excludes ineligible stays", async () => {
    const current = makeRow();
    mockInventory([
      makeRow({ id: "old-riviera", resortSlug: "riviera", check_out: "2026-04-17", title: "Expired Riviera demo" }),
      makeRow({ id: "old-bay-lake", check_out: "2026-05-12", title: "Expired Bay Lake demo" }),
      makeRow({ id: "old-grand-floridian", check_out: "2026-06-05", title: "Expired Grand Floridian demo" }),
      current,
      makeRow({ id: "sold-stay", status: "sold" }),
      makeRow({ id: "locked-stay", locked_until: new Date(Date.now() + 60_000).toISOString() }),
      makeRow({ id: "unapproved-stay", verification_status: "submitted" }),
      makeRow({ id: "test-stay", status: "test", is_test_listing: true }),
    ]);

    const items = await getSearchReadyStaysShowcase(3);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: current.id, resortName: "Current Resort", status: "active" });
    expect(items.map((item) => item.title)).not.toEqual(expect.arrayContaining([
      "Expired Riviera demo",
      "Expired Bay Lake demo",
      "Expired Grand Floridian demo",
    ]));
    expect(createSupabaseServerClient).toHaveBeenCalledOnce();
  });

  it("returns no cards for empty or failed live inventory instead of demo fallbacks", async () => {
    const empty = mockInventory([]);
    await expect(getSearchReadyStaysShowcase(3)).resolves.toEqual([]);
    expect(empty.client.from).toHaveBeenCalledWith("ready_stays");

    mockInventory([], { message: "inventory query failed" });
    await expect(getSearchReadyStaysShowcase(3)).resolves.toEqual([]);
  });
});
