import { NextResponse } from "next/server";

import { createSupabaseServerClient } from "@/lib/supabase-server";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { isPublicReadyStayRow } from "@/lib/ready-stays/visibility";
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
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return json({ error: "Sign in to share this Ready Stay." }, 401);

  const db = getSupabaseAdminClient() ?? supabase;
  const { data: ownerByUser, error: ownerByUserError } = await db
    .from("owners")
    .select("id, user_id, lifecycle_status")
    .eq("user_id", user.id)
    .maybeSingle();
  if (ownerByUserError) return json({ error: "Unable to verify listing access." }, 500);

  const { data: ownerById, error: ownerByIdError } = ownerByUser
    ? { data: null, error: null }
    : await db.from("owners").select("id, user_id, lifecycle_status").eq("id", user.id).maybeSingle();
  if (ownerByIdError) return json({ error: "Unable to verify listing access." }, 500);

  const owner = ownerByUser ?? ownerById;
  if (!owner) return json({ error: "Owner account not found." }, 403);

  const ownerIds = Array.from(new Set([user.id, owner.id, owner.user_id].filter((value): value is string => Boolean(value))));
  const { data: stay, error: stayError } = await db
    .from("ready_stays")
    .select("id, owner_id, status, verification_status, is_test_listing, is_visible_publicly, slug, title, image_url, check_out, check_in, room_type, expires_at, locked_until, sold_booking_request_id, guest_price_per_point_cents, points, resorts(name, slug, calculator_code)")
    .eq("id", id)
    .maybeSingle();
  if (stayError) return json({ error: "Unable to verify listing availability." }, 500);
  if (!stay || !ownerIds.includes(stay.owner_id)) return json({ error: "Ready Stay not found." }, 404);

  const visibilityRow = {
    ...stay,
    owner: { lifecycle_status: owner.lifecycle_status ?? "inactive" },
  };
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
    !isPublicReadyStayRow(visibilityRow)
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
  let referralSlug = new URL(request.url).searchParams.get("ref")?.trim() ?? "";
  const { data: ownAffiliate } = await db.from("affiliates").select("slug, status")
    .eq("auth_user_id", user.id).eq("status", "active").maybeSingle();
  if (ownAffiliate?.slug) referralSlug = ownAffiliate.slug;
  let shareHref = `/ready-stays/${stay.id}`;
  if (referralSlug) {
    const { data: resolved } = await db.rpc("resolve_affiliate", { slug_or_code: referralSlug });
    if (Array.isArray(resolved) && resolved[0]?.affiliate_id) shareHref = buildAffiliateReferralPath(referralSlug, `/ready-stays/${stay.id}`);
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
    href: shareHref,
  });
}
