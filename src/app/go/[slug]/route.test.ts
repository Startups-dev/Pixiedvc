import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const rpc = vi.fn();
vi.mock("@supabase/auth-helpers-nextjs", () => ({ createRouteHandlerClient: () => ({ rpc }) }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({})) }));
vi.mock("@/lib/app-url", () => ({ getAppBaseUrl: () => "https://hannadvc.com" }));

describe("/go affiliate redirects", () => {
  beforeEach(() => rpc.mockReset().mockResolvedValue({ data: [{ affiliate_id: "affiliate-1" }], error: null }));

  it("keeps an internal Ready Stay deep link and 90-day first-touch cookie", async () => {
    const request = new Request("https://hannadvc.com/go/partner?to=%2Fready-stays%2Fstay-1");
    Object.defineProperty(request, "cookies", { value: { has: () => false } });
    const response = await GET(request as never, { params: Promise.resolve({ slug: "partner" }) });
    expect(response.headers.get("location")).toBe("https://hannadvc.com/ready-stays/stay-1?ref=partner");
    expect(response.headers.get("set-cookie")).toContain("Max-Age=7776000");
  });

  it.each(["//outside.example/path", "https://outside.example/path", "\\\\outside.example"]) ("rejects external redirect target %s", async (to) => {
    const request = new Request(`https://hannadvc.com/go/partner?to=${encodeURIComponent(to)}`);
    Object.defineProperty(request, "cookies", { value: { has: () => true } });
    const response = await GET(request as never, { params: Promise.resolve({ slug: "partner" }) });
    expect(new URL(response.headers.get("location")!).origin).toBe("https://hannadvc.com");
  });
});
