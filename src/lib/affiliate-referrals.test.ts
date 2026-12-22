import { afterEach, describe, expect, it, vi } from "vitest";
import { buildAffiliateReferralPath, getReferralBaseUrl } from "@/lib/affiliate-referrals";

const oldEnv = { nodeEnv: process.env.NODE_ENV, site: process.env.NEXT_PUBLIC_SITE_URL, app: process.env.NEXT_PUBLIC_APP_URL };
afterEach(() => {
  vi.unstubAllEnvs();
  if (oldEnv.nodeEnv) vi.stubEnv("NODE_ENV", oldEnv.nodeEnv);
  process.env.NEXT_PUBLIC_SITE_URL = oldEnv.site;
  process.env.NEXT_PUBLIC_APP_URL = oldEnv.app;
});

describe("affiliate Ready Stay referral destinations", () => {
  it("builds a tracked exact-stay deep link through the validated redirect", () => {
    expect(buildAffiliateReferralPath("partner", "/ready-stays/stay-123"))
      .toBe("/go/partner?to=%2Fready-stays%2Fstay-123");
  });

  it("uses the HannaDVC production origin fallback rather than an obsolete brand domain", () => {
    vi.stubEnv("NODE_ENV", "production");
    process.env.NEXT_PUBLIC_SITE_URL = "";
    process.env.NEXT_PUBLIC_APP_URL = "";
    expect(getReferralBaseUrl()).toBe("https://hannadvc.com");
  });
});
