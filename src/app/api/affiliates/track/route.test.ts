import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const { recordClick } = vi.hoisted(() => ({ recordClick: vi.fn() }));
vi.mock("@/lib/affiliate-attribution", () => ({ recordAffiliateClickAttribution: recordClick }));

describe("affiliate attribution tracking", () => {
  beforeEach(() => recordClick.mockReset().mockResolvedValue({ ok: true, affiliateRef: "new-partner", affiliateId: "a-1", clickId: "click-2", visitorId: "v-1", visitorSessionId: "s-1", visitorSessionRowId: null }));

  function request(cookie?: string) {
    return new Request("https://hannadvc.com/api/affiliates/track", {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify({ ref: "new-partner", click_id: "click-2", path: "/ready-stays" }),
    });
  }

  it("sets a 90-day first-touch cookie when none exists", async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ accepted_ref: "new-partner" });
    expect(response.headers.get("set-cookie")).toContain("px_aff=new-partner");
    expect(response.headers.get("set-cookie")).toContain("Max-Age=7776000");
  });

  it("preserves an earlier referral and click cookie on competing later visits", async () => {
    const response = await POST(request("px_aff=first-partner; px_aff_click=old-click"));
    expect(await response.json()).toMatchObject({ accepted_ref: "first-partner" });
    expect(response.headers.get("set-cookie")).not.toContain("px_aff=new-partner");
    expect(response.headers.get("set-cookie")).not.toContain("px_aff_click=click-2");
  });
});
