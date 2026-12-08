import { beforeEach, describe, expect, it, vi } from "vitest";
import ReadyStayBookPage from "./page";

const state = vi.hoisted(() => ({ update: vi.fn(), from: vi.fn() }));
let adminClient: { from: ReturnType<typeof vi.fn> };

vi.mock("next/navigation", () => ({
  redirect: (href: string) => { throw new Error(`redirect:${href}`); },
}));
vi.mock("@/lib/supabase-server", () => ({
  createSupabaseServerClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: { id: "guest-1" } } }) } })),
}));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: vi.fn(() => adminClient) }));
vi.mock("@/lib/admin", () => ({ getCurrentUserAdminState: vi.fn(async () => ({ isAdmin: false })) }));
vi.mock("@/lib/booking-attribution", () => ({ attachBookingAttribution: vi.fn() }));
vi.mock("@/lib/ready-stays/test-pricing", () => ({ getReadyStayGuestTotalCents: vi.fn(() => 73600) }));

describe("Ready Stay booking page expiration guard", () => {
  beforeEach(() => {
    state.update.mockReset();
    const expiredStay = {
      id: "expired-stay",
      status: "active",
      owner_id: "owner-1",
      check_out: "2020-09-03",
      expires_at: null,
      slug: "expired-stay",
      title: "Expired stay",
      image_url: "https://example.test/image.jpg",
      verification_status: "approved",
      owner: { owners: [{ lifecycle_status: "active" }] },
    };
    state.from.mockImplementation((table: string) => table === "ready_stays" ? ({
      select: vi.fn(() => ({ eq: vi.fn(() => ({ in: vi.fn(() => ({ maybeSingle: vi.fn(async () => ({ data: expiredStay, error: null })) })) })) })),
      update: state.update,
    }) : ({}));
    adminClient = { from: state.from };
  });

  it("rejects a direct guest booking request for an expired active row before any lock or booking write", async () => {
    await expect(ReadyStayBookPage({ params: { id: "expired-stay" } })).rejects.toThrow("redirect:/ready-stays");
    expect(state.from).toHaveBeenCalledTimes(1);
    expect(state.from).toHaveBeenCalledWith("ready_stays");
    expect(state.update).not.toHaveBeenCalled();
  });
});
