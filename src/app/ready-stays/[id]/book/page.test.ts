import { beforeEach, describe, expect, it, vi } from "vitest";
import ReadyStayBookPage from "./page";

const state = vi.hoisted(() => ({
  currentUserId: "guest-1",
  currentStay: null as Record<string, unknown> | null,
  bookings: [] as Array<Record<string, unknown>>,
  updates: [] as Array<{ table: string; value: Record<string, unknown> }>,
  inserts: [] as Array<{ table: string; value: Record<string, unknown> }>,
  rpcs: [] as Array<{ name: string; args: Record<string, unknown> }>,
}));

function makeBuilder(table: string) {
  let operation: "select" | "insert" | "update" = "select";
  let value: Record<string, unknown> = {};
  const filters: Record<string, unknown> = {};
  const builder = {
    select: vi.fn(() => builder),
    eq: vi.fn((column: string, filterValue: unknown) => { filters[column] = filterValue; return builder; }),
    in: vi.fn(() => builder),
    is: vi.fn(() => builder),
    lt: vi.fn(() => builder),
    order: vi.fn(() => builder),
    insert: vi.fn((row: Record<string, unknown>) => {
      const exists = table === "booking_requests" && state.bookings.some((booking) => booking.id === row.id);
      if (exists) return { error: { code: "23505", message: "duplicate" } };
      state.inserts.push({ table, value: row });
      if (table === "booking_requests") state.bookings.push({ ...row });
      return { error: null };
    }),
    update: vi.fn((row: Record<string, unknown>) => { operation = "update"; value = row; return builder; }),
    maybeSingle: vi.fn(async () => {
      if (table === "ready_stays") {
        if (operation === "update") {
          state.updates.push({ table, value });
          if (filters.locked_until === null && state.currentStay?.locked_until != null) return { data: null, error: null };
          Object.assign(state.currentStay ?? {}, value);
          return { data: { id: state.currentStay?.id }, error: null };
        }
        return { data: state.currentStay, error: null };
      }
      if (table === "booking_requests") {
        if (operation === "insert") {
          state.inserts.push({ table, value });
          const exists = state.bookings.some((row) => row.id === value.id);
          if (exists) return { data: null, error: { code: "23505", message: "duplicate" } };
          state.bookings.push({ ...value });
          return { data: null, error: null };
        }
        return { data: state.bookings.find((row) => Object.entries(filters).every(([key, expected]) => row[key] === expected)) ?? null, error: null };
      }
      if (table === "profiles") return { data: { full_name: "Synthetic Guest", email: "guest@example.test" }, error: null };
      return { data: null, error: null };
    }),
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => builder.maybeSingle().then(resolve, reject),
  };
  return builder;
}

const mock = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));

vi.mock("next/navigation", () => ({
  redirect: (href: string) => { throw new Error(`redirect:${href}`); },
}));
vi.mock("@/lib/supabase-server", () => ({
  createSupabaseServerClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: { id: state.currentUserId } } }) } })),
}));
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: vi.fn(() => ({ from: mock.from, rpc: mock.rpc })),
}));
vi.mock("@/lib/admin", () => ({ getCurrentUserAdminState: vi.fn(async () => ({ isAdmin: false })) }));
vi.mock("@/lib/booking-attribution", () => ({ attachBookingAttribution: vi.fn(async () => undefined) }));
vi.mock("@/lib/ready-stays/test-pricing", () => ({ getReadyStayGuestTotalCents: vi.fn(() => 78000) }));

describe("Ready Stay booking lock ownership", () => {
  beforeEach(() => {
    state.currentUserId = "guest-1";
    state.bookings = [];
    state.updates = [];
    state.inserts = [];
    state.rpcs = [];
    state.currentStay = {
      id: "ready-stay-1",
      status: "active",
      owner_id: "owner-1",
      rental_id: "rental-1",
      resort_id: "resort-1",
      check_in: "2027-01-18",
      check_out: "2027-01-20",
      points: 26,
      room_type: "Deluxe Studio",
      calculator_room_code: "studio",
      calculator_view_code: "preferred",
      guest_price_per_point_cents: 3000,
      is_test_listing: false,
      is_visible_publicly: true,
      test_guest_total_cents: null,
      locked_until: null,
      lock_session_id: null,
      booking_request_id: null,
      sold_booking_request_id: null,
      slug: "synthetic-saratoga",
      title: "Synthetic Saratoga",
      image_url: "https://example.test/stay.jpg",
      expires_at: null,
      verification_status: "approved",
      owner: { owners: [{ lifecycle_status: "active" }] },
    };
    mock.from.mockImplementation((table: string) => makeBuilder(table));
    mock.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      state.rpcs.push({ name, args });
      return { data: { kind: "fixed_ready_stay", fixed_commission_cents: 6000 }, error: null };
    });
  });

  it("persists an unpaid booking and snapshots the fixed arrangement before redirecting", async () => {
    await expect(ReadyStayBookPage({ params: Promise.resolve({ id: "ready-stay-1" }) })).rejects.toThrow(/redirect:\/ready-stays\/ready-stay-1\/book\?lock=/);
    expect(state.bookings).toHaveLength(1);
    const booking = state.bookings[0];
    expect(booking).toMatchObject({ renter_id: "guest-1", status: "submitted", guest_total_cents: 78000 });
    expect(booking.payment_status).toBeUndefined();
    expect(state.currentStay).toMatchObject({ booking_request_id: booking.id, lock_session_id: booking.id });
    expect(state.rpcs).toContainEqual({ name: "snapshot_ready_stay_affiliate_commission_terms", args: { p_booking_request_id: booking.id, p_ready_stay_id: "ready-stay-1" } });
    expect(state.inserts).toHaveLength(1);
  });

  it("lets the authenticated renter continue through their active lock", async () => {
    const lockId = "booking-owner-1";
    state.bookings = [{ id: lockId, renter_id: "guest-1" }];
    state.currentStay = { ...state.currentStay, locked_until: new Date(Date.now() + 60_000).toISOString(), lock_session_id: lockId, booking_request_id: lockId };
    await expect(ReadyStayBookPage({ params: Promise.resolve({ id: "ready-stay-1" }), searchParams: Promise.resolve({ lock: lockId }) })).rejects.toThrow(`redirect:/ready-stays/ready-stay-1/book/package?lock=${lockId}`);
    expect(state.inserts).toHaveLength(0);
    expect(state.updates).toHaveLength(0);
  });

  it("does not let another guest use the active lock or clear it", async () => {
    const lockId = "booking-owner-1";
    state.currentUserId = "guest-2";
    state.bookings = [{ id: lockId, renter_id: "guest-1" }];
    state.currentStay = { ...state.currentStay, locked_until: new Date(Date.now() + 60_000).toISOString(), lock_session_id: lockId, booking_request_id: lockId };
    await expect(ReadyStayBookPage({ params: Promise.resolve({ id: "ready-stay-1" }), searchParams: Promise.resolve({ lock: lockId }) })).rejects.toThrow("redirect:/ready-stays");
    expect(state.inserts).toHaveLength(0);
    expect(state.updates).toHaveLength(0);
  });

  it("does not clear an active lock while its holder is still creating the booking", async () => {
    const lockId = "in-flight-lock";
    state.currentUserId = "guest-2";
    state.currentStay = { ...state.currentStay, locked_until: new Date(Date.now() + 60_000).toISOString(), lock_session_id: lockId };
    await expect(ReadyStayBookPage({ params: Promise.resolve({ id: "ready-stay-1" }) })).rejects.toThrow("redirect:/ready-stays");
    expect(state.updates).toHaveLength(0);
  });

  it.each([
    ["sold", { sold_booking_request_id: "sold-booking" }],
    ["withdrawn", { status: "withdrawn" }],
    ["expired", { check_out: "2020-09-03" }],
  ])("still rejects %s inventory", async (_label, override) => {
    state.currentStay = { ...state.currentStay, ...override };
    await expect(ReadyStayBookPage({ params: Promise.resolve({ id: "ready-stay-1" }) })).rejects.toThrow("redirect:/ready-stays");
    expect(state.inserts).toHaveLength(0);
  });
});
