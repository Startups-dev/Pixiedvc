import { describe, expect, it } from "vitest";
import { computeCapsForStay } from "@/lib/ready-stays/pricingEngine";
import { calculateReadyStayPayoutBreakdown } from "@/lib/ready-stays/payout-calculation";
import { validateReadyStayRates } from "@/lib/ready-stays/price-policy";

describe("Ready Stay seasonal guest prices and owner rate limits", () => {
  it.each([
    ["2027-01-18", "2027-01-20", 3000, "normal"],
    ["2027-01-29", "2027-01-31", 3000, "normal"],
    ["2027-03-24", "2027-03-26", 3400, "spring_break"],
  ])("uses the verified seasonal cap for %s to %s", (checkIn, checkOut, capCents, season) => {
    const caps = computeCapsForStay({ checkIn, checkOut, resortCalculatorCode: "SSR" });
    expect(caps.strictestCapCents).toBe(capCents);
    expect(caps.strictestSeasonType).toBe(season);
    expect(caps.maxOwnerPayoutStrictestCents).toBe(capCents - 700);
  });

  it("uses the strictest nightly cap for a mixed-season stay", () => {
    const caps = computeCapsForStay({
      checkIn: "2027-04-19",
      checkOut: "2027-04-22",
      resortCalculatorCode: "SSR",
    });
    expect(caps.nights.map((night) => night.seasonType)).toEqual(["spring_break", "spring_break", "normal"]);
    expect(caps.strictestSeasonType).toBe("normal");
    expect(caps.strictestCapCents).toBe(3000);
  });

  it("adds the resort modifier to the authoritative cap", () => {
    expect(computeCapsForStay({
      checkIn: "2027-03-24",
      checkOut: "2027-03-26",
      resortCalculatorCode: "VGF",
    }).strictestCapCents).toBe(3800);
  });

  it("uses the production Riviera code RVA and its $2 modifier", () => {
    const caps = computeCapsForStay({
      checkIn: "2027-01-29",
      checkOut: "2027-01-31",
      resortCalculatorCode: "RVA",
    });

    expect(caps.strictestCapCents).toBe(3200);
    expect(caps.maxOwnerPayoutStrictestCents).toBe(2500);
    expect(caps.maxOwnerPayoutStrictestCents + 200).toBe(2700);
  });

  it("supports a $31 listing cap with the same $5 Founder margin rule", () => {
    const guestPricePerPointCents = computeCapsForStay({
      checkIn: "2027-01-18",
      checkOut: "2027-01-20",
      resortCalculatorCode: "AKV",
    }).strictestCapCents;
    const rates = validateReadyStayRates({
      guestPricePerPointCents,
      ownerBaseRatePerPointCents: 2400,
      foundingBonusPerPointCents: 200,
    });

    expect(guestPricePerPointCents).toBe(3100);
    expect(rates).toMatchObject({ valid: true, marginPerPointCents: 500 });
    expect(2400 + 200).toBe(2600);
  });

  it("gives Founders the $2 bonus on top while holding guest price fixed", () => {
    const guestPricePerPointCents = 3000;
    const valid = validateReadyStayRates({ guestPricePerPointCents, ownerBaseRatePerPointCents: 2300, foundingBonusPerPointCents: 200 });
    const payout = calculateReadyStayPayoutBreakdown({
      points: 26,
      ownerBaseRatePerPointCents: 2300,
      foundingBonusPerPointCents: 200,
      guestPricePerPointCents,
    });
    expect(valid.valid).toBe(true);
    expect(payout.guestPricePerPointCents).toBe(3000);
    expect(payout.ownerTotalRatePerPointCents).toBe(2500);
    expect(payout.hannaMarginAfterBonusCents).toBe(13000);
  });

  it("allows the non-Founder max base with $7 margin and rejects a base above cap", () => {
    expect(validateReadyStayRates({ guestPricePerPointCents: 3000, ownerBaseRatePerPointCents: 2300, foundingBonusPerPointCents: 0 }).marginPerPointCents).toBe(700);
    expect(validateReadyStayRates({ guestPricePerPointCents: 3000, ownerBaseRatePerPointCents: 2301, foundingBonusPerPointCents: 0 })).toMatchObject({ valid: false, reason: "base_above_cap" });
  });

  it("validates the total cap and gives lower base selections higher margin", () => {
    const balanced = validateReadyStayRates({ guestPricePerPointCents: 3400, ownerBaseRatePerPointCents: 2600, foundingBonusPerPointCents: 200 });
    const maximum = validateReadyStayRates({ guestPricePerPointCents: 3400, ownerBaseRatePerPointCents: 2700, foundingBonusPerPointCents: 200 });
    expect(balanced).toMatchObject({ valid: true, marginPerPointCents: 600 });
    expect(maximum).toMatchObject({ valid: true, marginPerPointCents: 500 });
    expect(2700 + 200).toBe(2900);
    expect(validateReadyStayRates({ guestPricePerPointCents: 3400, ownerBaseRatePerPointCents: 2600, foundingBonusPerPointCents: 500 })).toMatchObject({ valid: false, reason: "total_above_cap" });
  });
});
