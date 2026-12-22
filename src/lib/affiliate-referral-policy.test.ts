import { describe, expect, it } from "vitest";
import { resolveFirstTouchReferral } from "@/lib/affiliate-referral-policy";

describe("affiliate first-touch referral resolution", () => {
  it("keeps the first captured referral when a later URL or payload names another affiliate", () => {
    expect(resolveFirstTouchReferral("first-affiliate", "later-affiliate")).toBe("first-affiliate");
  });

  it("accepts an explicit validated referral when no first-touch cookie exists", () => {
    expect(resolveFirstTouchReferral(null, "  affiliate-link  ")).toBe("affiliate-link");
  });

  it("returns no attribution when neither source exists", () => {
    expect(resolveFirstTouchReferral(null, null)).toBeNull();
  });
});
