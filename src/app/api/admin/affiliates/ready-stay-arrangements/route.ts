import { NextResponse } from "next/server";

import { createSupabaseServerClient } from "@/lib/supabase-server";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { requireAdminEmail } from "@/lib/require-admin";
import { isPublicReadyStayRow, type ReadyStayVisibilityRow } from "@/lib/ready-stays/visibility";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function adminContext() {
  const authClient = await createSupabaseServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  try { requireAdminEmail(user?.email); } catch { return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }; }
  const client = getSupabaseAdminClient();
  if (!user || !client) return { response: NextResponse.json({ error: "Admin access unavailable." }, { status: 503 }) };
  return { user, client };
}

export async function GET() {
  const context = await adminContext();
  if ("response" in context) return context.response;
  const { client } = context;
  const [arrangements, stays] = await Promise.all([
    client.from("affiliate_ready_stay_commission_arrangements")
      .select("id, affiliate_id, ready_stay_id, currency, fixed_commission_cents, payout_milestone, enabled, admin_notes, created_by, created_at, updated_by, updated_at, affiliate:affiliates(display_name, tier), ready_stay:ready_stays(title, check_in, check_out, status, slug, resorts(name))")
      .order("created_at", { ascending: false }),
    client.from("ready_stays")
      .select("id, title, slug, check_in, check_out, status, verification_status, is_test_listing, is_visible_publicly, expires_at, locked_until, sold_booking_request_id, image_url, owner:profiles!ready_stays_owner_id_fkey(owners!owners_user_id_fkey(lifecycle_status)), resorts(name)")
      .order("check_in", { ascending: true }),
  ]);
  if (arrangements.error || stays.error) return NextResponse.json({ error: "Unable to load Ready Stay arrangements." }, { status: 500 });
  const eligibleStays = (stays.data ?? []).filter((row) => isPublicReadyStayRow(row as ReadyStayVisibilityRow)).map((row) => ({
    id: row.id, title: row.title, check_in: row.check_in, check_out: row.check_out,
    resort: (row.resorts as { name?: string } | null)?.name ?? "Ready Stay",
  }));
  return NextResponse.json({ arrangements: arrangements.data ?? [], eligible_stays: eligibleStays });
}

export async function POST(request: Request) {
  const context = await adminContext();
  if ("response" in context) return context.response;
  const { client, user } = context;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const affiliateId = typeof body?.affiliate_id === "string" ? body.affiliate_id : "";
  const readyStayId = typeof body?.ready_stay_id === "string" ? body.ready_stay_id : "";
  const amount = typeof body?.fixed_commission_usd === "string" || typeof body?.fixed_commission_usd === "number"
    ? Number(body.fixed_commission_usd) : NaN;
  const notes = typeof body?.admin_notes === "string" ? body.admin_notes.trim().slice(0, 1000) || null : null;
  if (!UUID.test(affiliateId) || !UUID.test(readyStayId) || !Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) !== amount * 100) {
    return NextResponse.json({ error: "Choose an affiliate and eligible Ready Stay and enter a positive USD amount with at most two decimals." }, { status: 400 });
  }
  const [{ data: affiliate, error: affiliateError }, { data: stay, error: stayError }] = await Promise.all([
    client.from("affiliates").select("id, status").eq("id", affiliateId).maybeSingle(),
    client.from("ready_stays").select("id, title, slug, check_in, check_out, status, verification_status, is_test_listing, is_visible_publicly, expires_at, locked_until, sold_booking_request_id, image_url, owner:profiles!ready_stays_owner_id_fkey(owners!owners_user_id_fkey(lifecycle_status))")
      .eq("id", readyStayId).maybeSingle(),
  ]);
  if (affiliateError || !affiliate || !["active", "verified"].includes(String(affiliate.status).toLowerCase())) {
    return NextResponse.json({ error: "Affiliate must be active or verified." }, { status: 400 });
  }
  if (stayError || !stay || !isPublicReadyStayRow(stay as ReadyStayVisibilityRow)) return NextResponse.json({ error: "Only a currently public, eligible Ready Stay can have an arrangement." }, { status: 400 });

  const { data, error } = await client.from("affiliate_ready_stay_commission_arrangements").insert({
    affiliate_id: affiliateId,
    ready_stay_id: readyStayId,
    currency: "USD",
    fixed_commission_cents: Math.round(amount * 100),
    payout_milestone: "actual_check_in",
    enabled: true,
    admin_notes: notes,
    created_by: user.id,
    updated_by: user.id,
  }).select("id").single();
  if (error) return NextResponse.json({ error: error.code === "23505" ? "An enabled arrangement already exists for this affiliate and listing." : "Unable to create arrangement." }, { status: error.code === "23505" ? 409 : 500 });
  return NextResponse.json({ ok: true, id: data.id }, { status: 201 });
}

export async function PATCH(request: Request) {
  const context = await adminContext();
  if ("response" in context) return context.response;
  const { client, user } = context;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const id = typeof body?.id === "string" ? body.id : "";
  if (!UUID.test(id) || typeof body?.enabled !== "boolean") return NextResponse.json({ error: "Arrangement ID and enabled state are required." }, { status: 400 });
  const update: Record<string, unknown> = { enabled: body.enabled, updated_by: user.id, updated_at: new Date().toISOString() };
  if (body.fixed_commission_usd !== undefined) {
    const amount = Number(body.fixed_commission_usd);
    if (!Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) !== amount * 100) return NextResponse.json({ error: "Enter a positive USD amount with at most two decimals." }, { status: 400 });
    update.fixed_commission_cents = Math.round(amount * 100);
  }
  if (body.admin_notes !== undefined) update.admin_notes = typeof body.admin_notes === "string" ? body.admin_notes.trim().slice(0, 1000) || null : null;
  const { error } = await client.from("affiliate_ready_stay_commission_arrangements").update(update).eq("id", id);
  if (error) return NextResponse.json({ error: "Unable to update arrangement." }, { status: 500 });
  return NextResponse.json({ ok: true });
}
