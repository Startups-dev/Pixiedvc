import { describe, expect, it } from "vitest";

import { calculateCommission, commissionRateForAffiliate, commissionRateForTier, serviceRevenueCents } from "@/lib/affiliate-commissions";

describe("affiliate commission", () => {
  it("rounds to two decimals", () => {
    expect(calculateCommission(123.456, 0.10)).toBe(12.35);
  });

  it("handles empty values", () => {
    expect(calculateCommission(null, 0.07)).toBe(0);
    expect(calculateCommission(250, null)).toBe(0);
  });

  it("calculates the Riviera spread at 10%", () => {
    expect(serviceRevenueCents(144000, 120000)).toBe(24000);
    expect(calculateCommission(240, 0.10)).toBe(24);
  });

  it("rounds the $875 spread at Partner, Verified Partner, and Ambassador rates", () => {
    expect(calculateCommission(875, 0.10)).toBe(87.5);
    expect(calculateCommission(875, 0.125)).toBe(109.38);
    expect(calculateCommission(875, 0.15)).toBe(131.25);
  });

  it("maps existing canonical tiers without relying on legacy stored rates", () => {
    expect(commissionRateForTier("basic")).toBe(0.10);
    expect(commissionRateForTier("verified")).toBe(0.125);
    expect(commissionRateForTier("elite")).toBe(0.15);
    expect(commissionRateForTier("custom")).toBeNull();
  });

  it("maps only the known legacy defaults and holds custom rate overrides", () => {
    expect(commissionRateForAffiliate("partner", 0.06)).toBe(0.10);
    expect(commissionRateForAffiliate("verified", 0.07)).toBe(0.125);
    expect(commissionRateForAffiliate("elite", 0.08)).toBe(0.15);
    expect(commissionRateForAffiliate("elite", 0.12)).toBeNull();
  });
});
