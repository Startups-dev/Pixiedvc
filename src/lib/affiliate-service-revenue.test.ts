import { describe, expect, it } from "vitest";
import { calculateAffiliateServiceRevenue } from "@/lib/affiliate-service-revenue";

describe("affiliate service revenue commission basis", () => {
  it.each([
    [0.1, 8_750],
    [0.125, 10_938],
    [0.15, 13_125],
  ])("calculates from guest amount less locked owner payout at %s", (rate, commission) => {
    const result = calculateAffiliateServiceRevenue({
      guestAccommodationCents: 360_000,
      ownerPayoutCents: 272_500,
      currency: "USD",
      commissionRate: rate,
    });
    expect(result).toMatchObject({
      eligible: true,
      guestAccommodationCents: 360_000,
      ownerPayoutCents: 272_500,
      serviceRevenueCents: 87_500,
      commissionCents: commission,
    });
  });

  it("returns a legitimate zero commission for zero service revenue", () => {
    expect(calculateAffiliateServiceRevenue({ guestAccommodationCents: 10_000, ownerPayoutCents: 10_000, currency: "USD", commissionRate: 0.1 }))
      .toMatchObject({ eligible: true, serviceRevenueCents: 0, commissionCents: 0 });
  });

  it.each([
    [{ guestAccommodationCents: null, ownerPayoutCents: 10_000, currency: "USD", commissionRate: 0.1 }, "guest_amount_missing"],
    [{ guestAccommodationCents: 10_000, ownerPayoutCents: null, currency: "USD", commissionRate: 0.1 }, "owner_payout_missing"],
    [{ guestAccommodationCents: 10_000, ownerPayoutCents: 2_000, currency: null, commissionRate: 0.1 }, "currency_unavailable"],
    [{ guestAccommodationCents: 10_000, ownerPayoutCents: 2_000, currency: "CAD", commissionRate: 0.1 }, "unsupported_currency"],
    [{ guestAccommodationCents: 1_000, ownerPayoutCents: 2_000, currency: "USD", commissionRate: 0.1 }, "negative_service_revenue"],
    [{ guestAccommodationCents: 10_000, ownerPayoutCents: 2_000, currency: "USD", commissionRate: null }, "commission_rate_unavailable"],
  ] as const)("does not invent a commission when source data is unavailable: %s", (input, reason) => {
    expect(calculateAffiliateServiceRevenue(input)).toEqual({ eligible: false, reason });
  });
});
