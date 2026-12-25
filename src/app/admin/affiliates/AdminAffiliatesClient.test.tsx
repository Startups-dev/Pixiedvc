import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import AdminAffiliatesClient, { type AffiliateRow } from "./AdminAffiliatesClient";

const activeElite: AffiliateRow = {
  id: "affiliate-1",
  display_name: "Hillai",
  email: "hillai@example.test",
  website: null,
  social_links: [],
  promotion_description: null,
  traffic_estimate: null,
  slug: "hillai",
  referral_code: null,
  status: "active",
  tier: "elite",
  commission_rate: 0.08,
  auth_user_id: "auth-user-1",
  suspend_reason: null,
  review_notes: null,
  reviewed_at: null,
  created_at: "2026-12-24T00:00:00.000Z",
};

describe("AdminAffiliatesClient status edit mapping", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows Active and preserves active status when an active affiliate is saved unchanged", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: false });
    vi.stubGlobal("fetch", mockFetch);

    render(<AdminAffiliatesClient affiliates={[activeElite]} />);
    fireEvent.click(screen.getByText("Hillai").closest("button")!);

    const status = screen.getByLabelText("Status") as HTMLSelectElement;
    expect(status.value).toBe("active");
    expect(screen.getByRole("option", { name: "Active" })).toBeInTheDocument();
    expect(screen.getByLabelText("New conversion rate (% of service revenue)")).toHaveValue("15%");

    fireEvent.submit(screen.getByRole("button", { name: "Update affiliate" }).closest("form")!);
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));

    const [, options] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(options.body))).toMatchObject({ id: "affiliate-1", status: "active" });
    expect(JSON.parse(String(options.body))).not.toHaveProperty("commission_rate");
  });
});
