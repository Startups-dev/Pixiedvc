import { describe, expect, it } from "vitest";
import { getDefaultReadyStayCheckout } from "@/lib/ready-stays/date-input";

describe("Ready Stay date-only checkout defaults", () => {
  it("does not derive a checkout from blank or partial check-in input", () => {
    expect(getDefaultReadyStayCheckout("", "", "2026-12-01")).toBeNull();
    expect(getDefaultReadyStayCheckout("2027-", "", "2026-12-01")).toBeNull();
    expect(getDefaultReadyStayCheckout("0002-01-01", "", "2026-12-01")).toBeNull();
  });

  it.each([
    ["2027-01-31", "2027-02-01"],
    ["2026-12-31", "2027-01-01"],
    ["2028-02-28", "2028-02-29"],
  ])("defaults %s to the next calendar date %s", (checkIn, expected) => {
    expect(getDefaultReadyStayCheckout(checkIn, "", "2026-01-01")).toBe(expected);
  });

  it("replaces an invalid or non-later checkout but preserves a later checkout", () => {
    expect(getDefaultReadyStayCheckout("2027-01-31", "2027-01-31", "2026-01-01")).toBe("2027-02-01");
    expect(getDefaultReadyStayCheckout("2027-01-31", "not-a-date", "2026-01-01")).toBe("2027-02-01");
    expect(getDefaultReadyStayCheckout("2027-01-31", "2027-02-03", "2026-01-01")).toBe("2027-02-03");
  });
});
