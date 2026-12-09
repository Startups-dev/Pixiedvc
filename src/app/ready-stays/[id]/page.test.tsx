// @vitest-environment jsdom

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import ReadyStayDetailPage from "./page";

const queryState = vi.hoisted(() => ({
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  in: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: (href: string) => { throw new Error(`redirect:${href}`); },
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a>,
}));
vi.mock("@/lib/supabase-server", () => ({ createSupabaseServerClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: vi.fn(() => ({ from: queryState.from })) }));
vi.mock("@/lib/admin", () => ({ getCurrentUserAdminState: vi.fn(async () => ({ isAdmin: false })) }));
vi.mock("@/lib/ready-stays/test-pricing", () => ({ getReadyStayGuestTotalCents: vi.fn(() => 78000) }));
vi.mock("@/lib/resort-image", () => ({ resolveResortImage: vi.fn(() => ({ url: "/synthetic-resort.jpg" })) }));

const publicStay = {
  id: "stay-uuid-1",
  resort_id: "resort-1",
  check_in: "2027-01-18",
  check_out: "2027-01-20",
  points: 26,
  room_type: "Deluxe Studio - Preferred View",
  season_type: "standard",
  guest_price_per_point_cents: 3000,
  original_guest_price_per_point_cents: null,
  price_reduced_at: null,
  owner_price_per_point_cents: 2300,
  status: "active",
  is_test_listing: false,
  is_visible_publicly: true,
  test_guest_total_cents: null,
  slug: "saratoga-jan-18-2027",
  title: "Saratoga Springs ready stay",
  image_url: "/synthetic-resort.jpg",
  expires_at: null,
  locked_until: null,
  verification_status: "approved",
  owner: { owners: [{ lifecycle_status: "active" }] },
  resorts: { name: "Saratoga Springs", slug: "saratoga-springs", calculator_code: "SSR" },
};

describe("public Ready Stay detail navigation", () => {
  beforeEach(() => {
    const query = {
      select: queryState.select,
      eq: queryState.eq,
      in: queryState.in,
      maybeSingle: queryState.maybeSingle,
    };
    queryState.from.mockReset().mockReturnValue(query);
    queryState.select.mockReset().mockReturnValue(query);
    queryState.eq.mockReset().mockReturnValue(query);
    queryState.in.mockReset().mockReturnValue(query);
    queryState.maybeSingle.mockReset().mockResolvedValue({ data: publicStay, error: null });
  });

  it("renders the destination for the card UUID with the fields required by public availability checks", async () => {
    const destination = await ReadyStayDetailPage({ params: { id: publicStay.id } });
    render(destination);

    expect(queryState.from).toHaveBeenCalledWith("ready_stays");
    expect(queryState.eq).toHaveBeenCalledWith("id", publicStay.id);
    expect(queryState.select.mock.calls[0][0]).toContain("verification_status");
    expect(queryState.select.mock.calls[0][0]).toContain("locked_until");
    expect(screen.getByRole("heading", { name: "Saratoga Springs" })).toBeInTheDocument();
    expect(screen.getByText("Stay details")).toBeInTheDocument();
    expect(screen.getAllByText("Deluxe Studio - Preferred View").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Book this stay" })).toHaveAttribute(
      "href",
      `/ready-stays/${publicStay.id}/book`,
    );
    expect(screen.getByRole("button", { name: "Share Saratoga Springs Ready Stay" })).toBeInTheDocument();
  });

  it("uses the public share endpoint from the public detail page without navigating away", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      id: publicStay.id, resortName: "Saratoga Springs", checkIn: publicStay.check_in,
      checkOut: publicStay.check_out, points: 26, guestPricePerPointCents: 3000,
      guestTotalCents: 78000, imageUrl: "/synthetic-resort.jpg", roomType: publicStay.room_type,
      href: `/ready-stays/${publicStay.id}`,
    }) });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(await ReadyStayDetailPage({ params: { id: publicStay.id } }));
    await user.click(screen.getByRole("button", { name: "Share Saratoga Springs Ready Stay" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      `/api/ready-stays/${publicStay.id}/share`, expect.objectContaining({ cache: "no-store" }),
    ));
    expect(screen.getByRole("menu", { name: "Share this Ready Stay" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Book this stay" })).toHaveAttribute("href", `/ready-stays/${publicStay.id}/book`);
  });

  it.each([
    { verification_status: "proof_uploaded", locked_until: null },
    { verification_status: "approved", locked_until: new Date(Date.now() + 60_000).toISOString() },
  ])("continues to reject listings that fail public verification or lock checks", async (availabilityFields) => {
    queryState.maybeSingle.mockResolvedValue({ data: { ...publicStay, ...availabilityFields }, error: null });

    await expect(ReadyStayDetailPage({ params: { id: publicStay.id } })).rejects.toThrow("redirect:/ready-stays");
  });
});
