import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  application: null as Record<string, unknown> | null,
  authUser: null as { id: string; email: string } | null,
  affiliate: null as Record<string, unknown> | null,
  affiliateByAuth: null as Record<string, unknown> | null,
  generatedInvites: [] as string[],
  welcome: [] as string[],
  welcomePayloads: [] as Array<Record<string, unknown>>,
  welcomeStatus: "sent" as "sent" | "failed",
  schemaReady: true,
  failApplicationUpdate: false,
  affiliateLookupError: false,
  authLookupError: false,
  linkedAuthMissing: false,
  authLookups: 0,
  profile: null as Record<string, unknown> | null,
  writes: [] as Array<{ table: string; operation: string; value: Record<string, unknown> }>,
}));

vi.mock("@/lib/supabase-server", () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "admin-1", email: "admin@example.test" } } }) } }),
}));
vi.mock("@/lib/require-admin", () => ({ requireAdminEmail: () => undefined }));
vi.mock("@/lib/affiliate-referrals", () => ({ normalizeAffiliateSlug: (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") }));
vi.mock("@/lib/affiliate-emails", () => ({
  sendAffiliateRejection: vi.fn(async () => ({ status: "sent" })),
  sendAffiliateWelcome: vi.fn(async (payload: Record<string, unknown>) => { state.welcome.push("welcome"); state.welcomePayloads.push(payload); return { status: state.welcomeStatus }; }),
}));
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: () => ({
    auth: { admin: {
      getUserById: async (id: string) => ({
        data: { user: !state.linkedAuthMissing && state.authUser?.id === id ? state.authUser : null },
        error: state.linkedAuthMissing ? { message: "Synthetic deleted auth user" } : null,
      }),
      listUsers: async () => {
        state.authLookups++;
        return { data: { users: state.authUser ? [state.authUser] : [] }, error: state.authLookupError ? { message: "Synthetic auth outage" } : null };
      },
      generateLink: async (args: { type: string; email: string }) => {
        state.generatedInvites.push(args.email);
        state.authUser = { id: "new-auth-user", email: args.email };
        return { data: { user: state.authUser, properties: { action_link: "https://auth.example.test/verify?token=synthetic" } }, error: null };
      },
    } },
    from(table: string) {
      let operation = "select";
      let columns = "";
      let value: Record<string, unknown> = {};
      const filters: Array<[string, unknown]> = [];
      // Supabase's generated fluent query builder has overloaded return types.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const query: any = {
        select: (selection: string) => { columns = selection; return query; },
        eq: (column: string, item: unknown) => { filters.push([column, item]); return query; },
        maybeSingle: async () => {
          if (table === "affiliate_applications") {
            if (columns === "auth_user_id" && !state.schemaReady) return { data: null, error: { code: "42703", message: "column affiliate_applications.auth_user_id does not exist" } };
            if (columns === "auth_user_id") return { data: { auth_user_id: state.application?.auth_user_id ?? null }, error: null };
            return { data: state.application, error: null };
          }
          if (table === "affiliates") {
            if (state.affiliateLookupError) return { data: null, error: { message: "Synthetic affiliate lookup failure" } };
            if (filters.some(([column]) => column === "auth_user_id") && state.affiliateByAuth) return { data: state.affiliateByAuth, error: null };
            if (state.affiliate && filters.some(([column, item]) => column === "email" && item === state.affiliate?.email)) return { data: state.affiliate, error: null };
            if (state.affiliate && filters.some(([column, item]) => column === "auth_user_id" && item === state.affiliate?.auth_user_id)) return { data: state.affiliate, error: null };
            return { data: null, error: null };
          }
          if (table === "profiles") return { data: state.profile, error: null };
          return { data: null, error: null };
        },
        update: (payload: Record<string, unknown>) => { operation = "update"; value = payload; return query; },
        insert: (payload: Record<string, unknown>) => { operation = "insert"; value = payload; return query; },
        then: (resolve: (result: unknown) => unknown) => {
          state.writes.push({ table, operation, value });
          if (table === "affiliate_applications" && (!state.schemaReady || state.failApplicationUpdate)) {
            return Promise.resolve({ error: { code: "PGRST204", message: "Synthetic application write failure" } }).then(resolve);
          }
          if (table === "affiliate_applications" && state.application) Object.assign(state.application, value);
          if (table === "affiliates") state.affiliate = operation === "insert" ? { ...value, id: "affiliate-new" } : { ...state.affiliate, ...value };
          if (table === "profiles") state.profile = { ...state.profile, ...value };
          return Promise.resolve({ error: null }).then(resolve);
        },
      };
      return query;
    },
  }),
}));

import { PATCH } from "./route";

function request(action = "approve_basic") {
  return new Request("https://hannadvc.com/api/admin/affiliates/applications", {
    method: "PATCH", headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: "application-1", action }),
  });
}

describe("affiliate application approval notifications", () => {
  beforeEach(() => {
    state.application = {
      id: "application-1", display_name: "Synthetic Affiliate", email: "synthetic-affiliate@example.test",
      website: "https://example.test", social_links: [], traffic_estimate: "synthetic", promotion_description: "synthetic", status: "pending",
    };
    state.authUser = null;
    state.affiliate = null;
    state.affiliateByAuth = null;
    state.generatedInvites.length = 0;
    state.welcome.length = 0;
    state.welcomePayloads.length = 0;
    state.welcomeStatus = "sent";
    state.schemaReady = true;
    state.failApplicationUpdate = false;
    state.affiliateLookupError = false;
    state.authLookupError = false;
    state.linkedAuthMissing = false;
    state.authLookups = 0;
    state.profile = null;
    state.writes.length = 0;
  });

  it("sends the generated Auth invitation link in one tracked welcome email for a new user", async () => {
    const response = await PATCH(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, notification: "accepted" });
    expect(state.generatedInvites).toEqual(["synthetic-affiliate@example.test"]);
    expect(state.welcome).toHaveLength(1);
    expect(state.welcomePayloads[0]).toMatchObject({ accessUrl: "https://auth.example.test/verify?token=synthetic" });
    expect(state.application?.status).toBe("approved");
  });

  it("sends existing users a welcome and reports delivery-request failure without undoing approval", async () => {
    state.authUser = { id: "existing-auth-user", email: "synthetic-affiliate@example.test" };
    state.application = { ...state.application, auth_user_id: state.authUser.id };
    state.welcomeStatus = "failed";
    const response = await PATCH(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, notification: "failed" });
    expect(state.generatedInvites).toHaveLength(0);
    expect(state.welcome).toHaveLength(1);
    expect(state.application?.status).toBe("approved");
  });

  it("does not repeat approval notification work when the same action is submitted again", async () => {
    const first = await PATCH(request());
    expect(first.status).toBe(200);
    const second = await PATCH(request());
    expect(second.status).toBe(400);
    expect(state.generatedInvites).toHaveLength(1);
    expect(state.welcome).toHaveLength(1);
  });

  it("stops before any writes or Auth work when the required production column is missing", async () => {
    state.schemaReady = false;
    const response = await PATCH(request());
    expect(response.status).toBe(503);
    expect(state.authLookups).toBe(0);
    expect(state.generatedInvites).toHaveLength(0);
    expect(state.writes).toHaveLength(0);
    expect(state.welcome).toHaveLength(0);
    expect(state.application?.status).toBe("pending");
  });

  it("recovers a pre-migration partial approval using its existing affiliate and Auth account", async () => {
    state.authUser = { id: "existing-auth-user", email: "synthetic-affiliate@example.test" };
    state.application = { ...state.application, auth_user_id: state.authUser.id };
    state.affiliate = { id: "existing-affiliate", email: state.authUser.email, auth_user_id: state.authUser.id, slug: "keep-existing-slug", payout_email: "payout@example.test", status: "active", tier: "elite", commission_rate: 0.08 };
    const originalApplication = { ...state.application };
    const response = await PATCH(request("approve_elite"));
    expect(response.status).toBe(200);
    expect(state.affiliate).toMatchObject({ id: "existing-affiliate", slug: "keep-existing-slug", payout_email: "payout@example.test", auth_user_id: "existing-auth-user", status: "active" });
    expect(state.writes.filter((write) => write.table === "affiliates" && write.operation === "insert")).toHaveLength(0);
    expect(state.application).toMatchObject({ ...originalApplication, status: "approved", auth_user_id: "existing-auth-user" });
    expect(state.generatedInvites).toHaveLength(0);
    expect(state.welcomePayloads[0]).toMatchObject({ affiliateId: "existing-affiliate", accessUrl: null });
    const writeCount = state.writes.length;
    expect((await PATCH(request("approve_elite"))).status).toBe(400);
    expect(state.writes).toHaveLength(writeCount);
    expect(state.welcome).toHaveLength(1);
    expect(state.generatedInvites).toHaveLength(0);
  });

  it("accepts matching application, affiliate, and Auth links without creating another account", async () => {
    state.authUser = { id: "linked-auth-user", email: "synthetic-affiliate@example.test" };
    state.application = { ...state.application, auth_user_id: state.authUser.id };
    state.affiliate = { id: "linked-affiliate", email: state.authUser.email, auth_user_id: state.authUser.id, slug: "linked-affiliate" };
    expect((await PATCH(request("approve_elite"))).status).toBe(200);
    expect(state.generatedInvites).toHaveLength(0);
    expect(state.writes.filter((write) => write.table === "affiliates" && write.operation === "insert")).toHaveLength(0);
  });

  it("rejects conflicting application and affiliate Auth links before account or approval changes", async () => {
    state.authUser = { id: "affiliate-auth-user", email: "synthetic-affiliate@example.test" };
    state.application = { ...state.application, auth_user_id: "different-auth-user" };
    state.affiliate = { id: "linked-affiliate", email: state.authUser.email, auth_user_id: state.authUser.id, slug: "linked-affiliate" };
    const response = await PATCH(request("approve_elite"));
    expect(response.status).toBe(409);
    expect(state.writes).toHaveLength(0);
    expect(state.generatedInvites).toHaveLength(0);
    expect(state.welcome).toHaveLength(0);
  });

  it("rejects an Auth link that resolves to a different affiliate record", async () => {
    state.authUser = { id: "linked-auth-user", email: "synthetic-affiliate@example.test" };
    state.application = { ...state.application, auth_user_id: state.authUser.id };
    state.affiliate = { id: "email-affiliate", email: state.authUser.email, auth_user_id: null };
    state.affiliateByAuth = { id: "other-affiliate", email: "different-affiliate@example.test", auth_user_id: state.authUser.id };
    const response = await PATCH(request("approve_elite"));
    expect(response.status).toBe(409);
    expect(state.writes).toHaveLength(0);
    expect(state.generatedInvites).toHaveLength(0);
  });

  it("does not replace an application link whose auth account was deleted", async () => {
    state.authUser = { id: "linked-auth-user", email: "synthetic-affiliate@example.test" };
    state.application = { ...state.application, auth_user_id: state.authUser.id };
    state.linkedAuthMissing = true;
    const response = await PATCH(request("approve_elite"));
    expect(response.status).toBe(409);
    expect(state.generatedInvites).toHaveLength(0);
    expect(state.writes).toHaveLength(0);
  });

  it("does not relink an unlinked existing Auth account by email alone", async () => {
    state.authUser = { id: "unlinked-auth-user", email: "synthetic-affiliate@example.test" };
    const response = await PATCH(request("approve_elite"));
    expect(response.status).toBe(409);
    expect(state.writes).toHaveLength(0);
    expect(state.generatedInvites).toHaveLength(0);
    expect(state.welcome).toHaveLength(0);
  });

  it("rejects a linked Auth account whose email differs from the application", async () => {
    state.authUser = { id: "wrong-email-auth-user", email: "different@example.test" };
    state.application = { ...state.application, auth_user_id: state.authUser.id };
    const response = await PATCH(request("approve_elite"));
    expect(response.status).toBe(409);
    expect(state.writes).toHaveLength(0);
    expect(state.generatedInvites).toHaveLength(0);
  });

  it("reuses a new account and affiliate after a late application-write failure", async () => {
    state.failApplicationUpdate = true;
    expect((await PATCH(request())).status).toBe(400);
    expect(state.application?.status).toBe("pending");
    expect(state.generatedInvites).toHaveLength(1);
    expect(state.affiliate?.auth_user_id).toBe("new-auth-user");
    expect(state.welcome).toHaveLength(0);
    state.failApplicationUpdate = false;
    expect((await PATCH(request())).status).toBe(200);
    expect(state.writes.filter((write) => write.table === "affiliates" && write.operation === "insert")).toHaveLength(1);
    expect(state.generatedInvites).toHaveLength(1);
    expect(state.welcome).toHaveLength(1);
    expect(state.welcomePayloads[0]).toMatchObject({ accessUrl: null });
  });

  it("does not create or invite users when an existing-affiliate lookup fails", async () => {
    state.affiliateLookupError = true;
    expect((await PATCH(request())).status).toBe(503);
    expect(state.writes).toHaveLength(0);
    expect(state.generatedInvites).toHaveLength(0);
    expect(state.welcome).toHaveLength(0);
  });

  it("does not interpret an Auth lookup outage as an absent account", async () => {
    state.authLookupError = true;
    expect((await PATCH(request())).status).toBe(502);
    expect(state.writes).toHaveLength(0);
    expect(state.generatedInvites).toHaveLength(0);
    expect(state.welcome).toHaveLength(0);
  });

  it.each(["approve_basic", "approve_verified", "approve_elite"])("%s grants active access without changing existing profile roles", async (action) => {
    state.authUser = { id: "existing-auth-user", email: "synthetic-affiliate@example.test" };
    state.application = { ...state.application, auth_user_id: state.authUser.id };
    state.profile = { id: state.authUser.id, role: "owner" };
    expect((await PATCH(request(action))).status).toBe(200);
    expect(state.affiliate?.status).toBe("active");
    expect(state.profile.role).toBe("owner");
    expect(state.application?.status).toBe("approved");
  });

  it("preserves the Elite tier for the explicit top-tier approval action", async () => {
    expect((await PATCH(request("approve_elite"))).status).toBe(200);
    expect(state.affiliate).toMatchObject({ tier: "elite", status: "active", commission_rate: 0.15 });
  });
});
