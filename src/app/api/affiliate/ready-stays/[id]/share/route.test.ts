import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const { userMock, affiliateMock, publicGetMock } = vi.hoisted(() => ({
  userMock: vi.fn(),
  affiliateMock: vi.fn(),
  publicGetMock: vi.fn(),
}));

vi.mock("@/lib/supabase-server", () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: userMock } }) }));
vi.mock("@/lib/affiliates", () => ({ getAffiliateForUser: affiliateMock, isActiveAffiliateStatus: (status: string) => status === "active" || status === "verified" }));
vi.mock("@/app/api/ready-stays/[id]/share/route", () => ({ GET: publicGetMock }));

describe("affiliate Ready Stay share endpoint", () => {
  beforeEach(() => {
    userMock.mockReset();
    affiliateMock.mockReset();
    publicGetMock.mockReset();
  });

  it("requires an authenticated active affiliate and delegates current eligibility to the public share resolver", async () => {
    userMock.mockResolvedValue({ data: { user: { id: "user-1", email: "affiliate@example.test" } } });
    affiliateMock.mockResolvedValue({ id: "affiliate-1", slug: "partner", status: "active" });
    publicGetMock.mockResolvedValue(new Response(JSON.stringify({ href: "/go/partner?to=%2Fready-stays%2Fstay-1" }), { status: 200 }));
    const response = await GET(new Request("https://hannadvc.com/api/affiliate/ready-stays/stay-1/share"), { params: { id: "stay-1" } });
    expect(response.status).toBe(200);
    expect(publicGetMock).toHaveBeenCalledWith(expect.any(Request), { params: { id: "stay-1" } });
    const forwarded = publicGetMock.mock.calls[0][0] as Request;
    expect(new URL(forwarded.url).searchParams.get("ref")).toBe("partner");
  });

  it("denies unauthenticated callers", async () => {
    userMock.mockResolvedValue({ data: { user: null } });
    const response = await GET(new Request("https://hannadvc.com/api/affiliate/ready-stays/stay-1/share"), { params: { id: "stay-1" } });
    expect(response.status).toBe(401);
    expect(publicGetMock).not.toHaveBeenCalled();
  });

  it("denies inactive affiliates", async () => {
    userMock.mockResolvedValue({ data: { user: { id: "user-1", email: "affiliate@example.test" } } });
    affiliateMock.mockResolvedValue({ id: "affiliate-1", slug: "partner", status: "paused" });
    const response = await GET(new Request("https://hannadvc.com/api/affiliate/ready-stays/stay-1/share"), { params: { id: "stay-1" } });
    expect(response.status).toBe(403);
    expect(publicGetMock).not.toHaveBeenCalled();
  });
});
