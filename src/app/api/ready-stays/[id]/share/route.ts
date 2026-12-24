import { NextResponse } from "next/server";

import { createSupabaseServerClient } from "@/lib/supabase-server";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { isPublicReadyStayRow } from "@/lib/ready-stays/visibility";
import type { ReadyStayVisibilityRow } from "@/lib/ready-stays/visibility";
import { resolveReadyStayEffectiveStatus } from "@/lib/ready-stays/effective-status";
import { resolveResortImage } from "@/lib/resort-image";
import { buildAffiliateReferralPath } from "@/lib/affiliate-referrals";

export const dynamic = "force-dynamic";

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> | { id: string } },
) {
  const { id } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return json({ error: "Invalid Ready Stay ID." }, 400);
  }

  const supabase = await createSupabaseServerClient();
  const db = getSupabaseAdminClient() ?? supabase;
  const { data: stay, error } = await db
    .from("ready_stays")
    .select("id, status, verification_status, is_test_listing, is_visible_publicly, slug, title, image_url, check_out, check_in, room_type, expires_at, locked_until, sold_booking_request_id, guest_price_per_point_cents, points, owner:profiles!ready_stays_owner_id_fkey(owners!owners_user_id_fkey(lifecycle_status)), resorts(name, slug, calculator_code)")
    .eq("id", id)
    .maybeSingle();

  if (error) return json({ error: "Unable to verify listing availability." }, 500);
  if (!stay) return json({ error: "Ready Stay not found." }, 404);

  const currentStatus = resolveReadyStayEffectiveStatus({
    status: stay.status,
    check_out: stay.check_out,
    expires_at: stay.expires_at,
    is_test_listing: stay.is_test_listing,
    sold_booking_request_id: stay.sold_booking_request_id,
  });
  if (
    stay.status !== "active" ||
    stay.is_test_listing ||
    currentStatus.isBooked ||
    currentStatus.isExpired ||
    !isPublicReadyStayRow(stay as ReadyStayVisibilityRow)
  ) {
    return json({ error: "This Ready Stay is no longer available to share." }, 409);
  }

  const guestPricePerPointCents = Number(stay.guest_price_per_point_cents);
  const points = Number(stay.points);
  const guestTotalCents = guestPricePerPointCents * points;
  if (!Number.isSafeInteger(guestPricePerPointCents) || guestPricePerPointCents <= 0 || !Number.isSafeInteger(points) || points <= 0 || !Number.isSafeInteger(guestTotalCents)) {
    return json({ error: "The current guest price is unavailable." }, 409);
  }

  const resorts = Array.isArray(stay.resorts) ? stay.resorts[0] : stay.resorts;
  const resortImage = resolveResortImage({ resortCode: resorts?.calculator_code, resortSlug: resorts?.slug, imageIndex: 1 });
  const explicitRef = new URL(request.url).searchParams.get("ref")?.trim() ?? "";
  let requestedRef = explicitRef;
  // Signed-in approved affiliates share their own identity. Public visitors
  // may only re-share the affiliate explicitly present in this page URL.
  const { data: { user } } = await supabase.auth.getUser();
  if (user) {
    const { data: ownAffiliate } = await db.from("affiliates")
      .select("slug, status")
      .eq("auth_user_id", user.id)
      .eq("status", "active")
      .maybeSingle();
    if (ownAffiliate?.slug) requestedRef = ownAffiliate.slug;
  }
  let href = `/ready-stays/${stay.id}`;
  if (requestedRef) {
    const { data: resolvedAffiliate, error: referralError } = await db.rpc("resolve_affiliate", { slug_or_code: requestedRef });
    const affiliate = Array.isArray(resolvedAffiliate) ? resolvedAffiliate[0] : null;
    if (referralError || !affiliate?.affiliate_id) return json({ error: "Referral link is unavailable." }, 400);
    href = buildAffiliateReferralPath(requestedRef, `/ready-stays/${stay.id}`);
  }

  return json({
    id: stay.id,
    resortName: resorts?.name ?? "Disney Vacation Club resort",
    roomType: typeof stay.room_type === "string" && stay.room_type.trim() ? stay.room_type.trim() : null,
    checkIn: stay.check_in,
    checkOut: stay.check_out,
    points,
    guestPricePerPointCents,
    guestTotalCents,
    imageUrl: resortImage.url,
    href,
  });
}
