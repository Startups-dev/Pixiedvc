import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import AdminAffiliateConversionsClient, { type AffiliateConversionRow } from "./AdminAffiliateConversionsClient";

const legacyConversion: AffiliateConversionRow = {
  id: "conversion-legacy",
  status: "approved",
  booking_amount_usd: 1440,
  owner_payout_usd: null,
  owner_payout_source: null,
  service_revenue_usd: null,
  review_required: false,
  review_reason: null,
  commission_rate: 0.08,
  commission_amount_usd: 115.2,
  confirmed_at: "2026-12-01T00:00:00.000Z",
  created_at: "2026-12-01T00:00:00.000Z",
  reviewed_by: null,
  reviewed_at: null,
  review_notes: null,
  voided_by: null,
  voided_at: null,
  void_reason: null,
  affiliate: { display_name: "Synthetic Affiliate" },
};

describe("AdminAffiliateConversionsClient recorded commission basis", () => {
  it("does not label a legacy commission as a service-revenue rate when its basis is unavailable", () => {
    render(<AdminAffiliateConversionsClient conversions={[legacyConversion]} />);

    expect(screen.getByText("Recorded commission rate 8% · basis unavailable")).toBeInTheDocument();
    expect(screen.queryByText("Commission 8% of service revenue")).not.toBeInTheDocument();
  });
});
