import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { requireAdminEmail } from "@/lib/require-admin";
import { getAffiliateCommissionPayoutHoldReason } from "@/lib/affiliate-conversions";

export async function PATCH(request: Request) {
  const authClient = await createSupabaseServerClient();
  const {
    data: { user },
  } = await authClient.auth.getUser();

  try {
    requireAdminEmail(user?.email);
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const payload = await request.json();
  const { id, status, booking_amount_usd, review_notes, void_reason } = payload ?? {};

  if (!id) {
    return NextResponse.json({ error: "Missing conversion id" }, { status: 400 });
  }

  const client = getSupabaseAdminClient();
  if (!client) {
    return NextResponse.json(
      { error: "Server misconfigured: missing service role client" },
      { status: 500 },
    );
  }

  if (status === "paid") {
    return NextResponse.json(
      { error: "Conversions cannot be marked paid from review. Use affiliate payout items." },
      { status: 400 },
    );
  }

  if (status === "approved") {
    const { data: current, error: lookupError } = await client
      .from("affiliate_conversions")
      .select("id, booking_request_id, review_required, service_revenue_usd, commission_amount_usd, commission_method, commission_check_in_verified_at, payout_hold_reason, payout_run_id")
      .eq("id", id)
      .maybeSingle();
    if (lookupError) return NextResponse.json({ error: lookupError.message }, { status: 400 });
    if (!current) return NextResponse.json({ error: "Conversion not found." }, { status: 404 });
    if (current.review_required || current.service_revenue_usd == null || current.commission_amount_usd == null) {
      return NextResponse.json({ error: "This conversion requires financial review before approval." }, { status: 409 });
    }
    if (current.payout_hold_reason) return NextResponse.json({ error: "This conversion has an unresolved cancellation, refund, dispute, or manual payout hold." }, { status: 409 });
    if (current.commission_method === "fixed_ready_stay" && !current.commission_check_in_verified_at) {
      return NextResponse.json({ error: "A fixed Ready Stay commission cannot be approved before actual check-in is verified by an admin." }, { status: 409 });
    }
    if (current.commission_method === "fixed_ready_stay") {
      const risk = await getAffiliateCommissionPayoutHoldReason(client, current.booking_request_id);
      if (risk) {
        await client.from("affiliate_conversions").update({
          status: "pending",
          payout_hold_reason: risk,
          payout_hold_set_by: user.id,
          payout_hold_set_at: new Date().toISOString(),
        }).eq("id", id).is("payout_run_id", null);
        return NextResponse.json({ error: "A booking payment or cancellation issue needs manual review before approval." }, { status: 409 });
      }
    }
  }

  const holdAction = payload?.payout_hold_action;
  if (holdAction !== undefined) {
    const { data: current, error: lookupError } = await client.from("affiliate_conversions")
      .select("id, payout_run_id, status").eq("id", id).maybeSingle();
    if (lookupError) return NextResponse.json({ error: lookupError.message }, { status: 400 });
    if (!current) return NextResponse.json({ error: "Conversion not found." }, { status: 404 });
    if (current.payout_run_id || current.status === "paid") return NextResponse.json({ error: "A payout-linked or paid conversion cannot be changed by this hold control." }, { status: 409 });
    if (holdAction === "set") {
      const reason = typeof payload?.payout_hold_reason === "string" ? payload.payout_hold_reason.trim() : "";
      if (!reason || reason.length > 500) return NextResponse.json({ error: "A concise hold reason is required." }, { status: 400 });
      const { error } = await client.from("affiliate_conversions").update({
        status: "pending", payout_hold_reason: reason, payout_hold_set_by: user.id,
        payout_hold_set_at: new Date().toISOString(), payout_hold_cleared_by: null,
        payout_hold_cleared_at: null, payout_hold_resolution: null, updated_at: new Date().toISOString(),
      }).eq("id", id).is("payout_run_id", null);
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });
      return NextResponse.json({ ok: true });
    }
    if (holdAction === "clear") {
      const resolution = typeof payload?.payout_hold_resolution === "string" ? payload.payout_hold_resolution.trim() : "";
      if (!resolution || resolution.length > 1000) return NextResponse.json({ error: "A resolution note is required." }, { status: 400 });
      const { data: conversion, error: conversionError } = await client.from("affiliate_conversions")
        .select("commission_method, commission_check_in_verified_at, booking_request_id")
        .eq("id", id).maybeSingle();
      if (conversionError || !conversion) return NextResponse.json({ error: "Unable to verify conversion status." }, { status: 400 });
      if (conversion.commission_method === "fixed_ready_stay") {
        if (!conversion.commission_check_in_verified_at) return NextResponse.json({ error: "The payout hold cannot be cleared before actual check-in is verified." }, { status: 409 });
        const risk = await getAffiliateCommissionPayoutHoldReason(client, conversion.booking_request_id);
        if (risk) return NextResponse.json({ error: "Recorded payment or cancellation data still requires review." }, { status: 409 });
      }
      const { error } = await client.from("affiliate_conversions").update({
        payout_hold_reason: null, payout_hold_cleared_by: user.id,
        payout_hold_cleared_at: new Date().toISOString(), payout_hold_resolution: resolution,
        updated_at: new Date().toISOString(),
      }).eq("id", id).is("payout_run_id", null);
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Invalid payout hold action." }, { status: 400 });
  }

  const nowIso = new Date().toISOString();
  const update: Record<string, unknown> = {
    booking_amount_usd: booking_amount_usd ?? null,
    updated_at: nowIso,
  };

  if (status) {
    update.status = status;
  }

  if (status === "approved") {
    update.reviewed_by = user.id;
    update.reviewed_at = nowIso;
    update.review_notes = typeof review_notes === "string" && review_notes.trim() ? review_notes.trim() : null;
  }

  if (status === "void") {
    const reason = typeof void_reason === "string" ? void_reason.trim() : "";
    if (!reason) {
      return NextResponse.json({ error: "Void reason is required." }, { status: 400 });
    }
    update.voided_by = user.id;
    update.voided_at = nowIso;
    update.void_reason = reason;
  }

  const { error } = await client
    .from("affiliate_conversions")
    .update(update)
    .eq("id", id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  console.info("[affiliate-payout-audit]", {
    action: "review_conversion",
    conversion_id: id,
    admin_user_id: user.id,
    result: "ok",
  });

  return NextResponse.json({ ok: true });
}
