import { NextRequest, NextResponse } from "next/server";

import { createSupabaseServerClient } from "@/lib/supabase-server";
import { isOwnerLifecycleActive } from "@/lib/owner/lifecycle";
import { resolveReadyStayFoundingBonusSnapshot } from "@/lib/ready-stays/founding-bonus-snapshot";
import { computeCapsForStay } from "@/lib/ready-stays/pricingEngine";
import { validateReadyStayRates } from "@/lib/ready-stays/price-policy";
import { resolveReadyStayCommittedBonusPerPointCents } from "@/lib/ready-stays/owner-payout";
import { hasReadyStayExpiredBookingWindow } from "@/lib/ready-stays/effective-status";
import type { FoundingOwnerBonusFields } from "@/lib/founding-owner-bonus";
import { isValidDvcAccommodationIdentity } from "../../../../../packages/pixiedvc-calculator/src/engine/accommodations";
import type { RoomCode, ViewCode } from "../../../../../packages/pixiedvc-calculator/src/engine/types";

const GLOBAL_MIN_OWNER_CENTS = 1400;

export async function POST(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: ownerRecord, error: ownerRecordError } = await supabase
    .from("owners")
    .select("id, lifecycle_status, founding_owner_bonus_cents_per_point, founding_owner_bonus_started_at, founding_owner_bonus_expires_at")
    .eq("user_id", user.id)
    .maybeSingle();

  if (ownerRecordError) {
    return NextResponse.json({ error: "Unable to verify owner account status." }, { status: 500 });
  }

  if (!isOwnerLifecycleActive(ownerRecord)) {
    return NextResponse.json({ error: "Owner account is not active for new Ready Stay listings." }, { status: 403 });
  }

  const payload = await request.json();
  const rentalId = typeof payload?.rental_id === "string" ? payload.rental_id.trim() : "";
  const ownerPrice = Number(payload?.owner_price_per_point_cents);

  if (!rentalId || !Number.isSafeInteger(ownerPrice)) {
    return NextResponse.json({ error: "Missing rental or pricing." }, { status: 400 });
  }
  if (ownerPrice <= 0) {
    return NextResponse.json({ error: "Invalid owner price." }, { status: 400 });
  }

  const { data: rental } = await supabase
    .from("rentals")
    .select("id, owner_user_id, resort_id, resort_code, check_in, check_out, points_required, room_type, calculator_room_code, calculator_view_code, match_id")
    .eq("id", rentalId)
    .maybeSingle();

  if (!rental || rental.owner_user_id !== user.id) {
    return NextResponse.json({ error: "Reservation not found." }, { status: 404 });
  }

  if (rental.match_id) {
    return NextResponse.json({ error: "Ready stays require an owner reservation." }, { status: 400 });
  }

  if (!rental.resort_id || !rental.check_in || !rental.check_out || !rental.room_type || !rental.points_required) {
    return NextResponse.json({ error: "Reservation details missing." }, { status: 400 });
  }
  if (hasReadyStayExpiredBookingWindow({ check_out: rental.check_out })) {
    return NextResponse.json({ error: "This reservation has passed the Ready Stay booking cutoff and cannot be listed." }, { status: 409 });
  }

  const { data: resort, error: resortError } = await supabase
    .from("resorts")
    .select("name, slug, calculator_code")
    .eq("id", rental.resort_id)
    .maybeSingle();
  if (resortError) {
    return NextResponse.json({ error: "Unable to load resort metadata." }, { status: 500 });
  }

  const calculatorRoomCode =
    typeof rental.calculator_room_code === "string" ? rental.calculator_room_code.trim().toUpperCase() : "";
  const calculatorViewCode =
    typeof rental.calculator_view_code === "string" ? rental.calculator_view_code.trim().toUpperCase() : "";

  if ((calculatorRoomCode && !calculatorViewCode) || (!calculatorRoomCode && calculatorViewCode)) {
    return NextResponse.json({ error: "invalid_accommodation" }, { status: 400 });
  }

  const resortCode = resort?.calculator_code ?? rental.resort_code ?? resort?.slug ?? "";
  if (
    calculatorRoomCode &&
    calculatorViewCode &&
    !isValidDvcAccommodationIdentity({
      resortCode,
      roomCode: calculatorRoomCode as RoomCode,
      viewCode: calculatorViewCode as ViewCode,
    })
  ) {
    return NextResponse.json({ error: "invalid_accommodation" }, { status: 400 });
  }

  const { data: milestones } = await supabase
    .from("rental_milestones")
    .select("code, status")
    .eq("rental_id", rental.id);

  const { data: reservationProof } = await supabase
    .from("rental_documents")
    .select("id, storage_path, meta")
    .eq("rental_id", rental.id)
    .eq("type", "disney_confirmation_email")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const confirmationReady = (milestones ?? []).some(
    (item) => item.code === "disney_confirmation_uploaded" && item.status === "completed",
  );

  if (!confirmationReady) {
    return NextResponse.json({ error: "Disney confirmation is required before publishing." }, { status: 400 });
  }

  if (!reservationProof?.id) {
    return NextResponse.json(
      { error: "Upload reservation proof before listing this Ready Stay." },
      { status: 400 },
    );
  }

  const caps = computeCapsForStay({
    checkIn: rental.check_in,
    checkOut: rental.check_out,
    resortCalculatorCode: resort?.calculator_code ?? null,
  });
  const maxOwnerPayoutCents = caps.maxOwnerPayoutStrictestCents;
  const guestPrice = caps.strictestCapCents;
  const minOwnerCents = GLOBAL_MIN_OWNER_CENTS;

  const proofUploadedAt = new Date().toISOString();
  const foundingBonusSnapshot = resolveReadyStayFoundingBonusSnapshot({
    previous: null,
    next: {
      verificationStatus: "proof_uploaded",
      verificationSubmittedAt: proofUploadedAt,
      foundingBonusPerPointCents: null,
    },
    owner: ownerRecord,
    now: new Date(proofUploadedAt),
  });
  const rateValidation = validateReadyStayRates({
    guestPricePerPointCents: guestPrice,
    ownerBaseRatePerPointCents: ownerPrice,
    foundingBonusPerPointCents: foundingBonusSnapshot.foundingBonusPerPointCents ?? 0,
  });
  if (ownerPrice < minOwnerCents) {
    return NextResponse.json(
      { error: `Owner price below minimum. Minimum is $${(minOwnerCents / 100).toFixed(2)}/pt.` },
      { status: 400 },
    );
  }
  if (!rateValidation.valid) {
    return NextResponse.json(
      { error: `Owner base and Founders bonus exceed the maximum for these dates/resort. Max base is $${(maxOwnerPayoutCents / 100).toFixed(2)}/pt.` },
      { status: 400 },
    );
  }

  const { data: createdReadyStay, error: insertError } = await supabase
    .from("ready_stays")
    .insert({
      owner_id: user.id,
      rental_id: rental.id,
      resort_id: rental.resort_id,
      check_in: rental.check_in,
      check_out: rental.check_out,
      points: rental.points_required,
      room_type: rental.room_type,
      calculator_room_code: calculatorRoomCode || null,
      calculator_view_code: calculatorViewCode || null,
      season_type: caps.strictestSeasonType,
      owner_price_per_point_cents: ownerPrice,
      guest_price_per_point_cents: guestPrice,
      founding_bonus_per_point_cents: foundingBonusSnapshot.foundingBonusPerPointCents,
      status: "draft",
      reservation_proof_path: reservationProof.storage_path ?? null,
      reservation_proof_name:
        typeof reservationProof.meta?.original_name === "string" ? reservationProof.meta.original_name : null,
      reservation_proof_uploaded_at: proofUploadedAt,
      verification_status: "proof_uploaded",
      verification_submitted_at: proofUploadedAt,
    })
    .select("id, status, verification_status")
    .single();

  if (insertError) {
    const isDuplicate = insertError.code === "23505" || /duplicate key/i.test(insertError.message ?? "");
    if (isDuplicate) {
      const { data: existingReadyStay } = await supabase
        .from("ready_stays")
        .select("id")
        .eq("rental_id", rental.id)
        .eq("owner_id", user.id)
        .maybeSingle();
      if (existingReadyStay?.id) {
        return NextResponse.json({ ok: true, id: existingReadyStay.id, alreadyListed: true });
      }
    }
    console.error("Ready Stay submission transaction failed", { code: insertError.code });
    return NextResponse.json({ error: "Unable to save your Ready Stay submission. Please try again or contact concierge." }, { status: 500 });
  }

  // The trigger commits the alert AND durable email intent with the submission.
  // Scheduled delivery needs no work from this HTTP process after the save.

  return NextResponse.json({
    ok: true,
    id: createdReadyStay.id,
    alreadyListed: false,
    status: "draft",
  });
}

export async function PATCH(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const payload = await request.json().catch(() => ({}));
  const readyStayId = typeof payload?.id === "string" ? payload.id.trim() : "";
  const ownerPrice = Number(payload?.owner_price_per_point_cents);

  if (!readyStayId || !Number.isSafeInteger(ownerPrice)) {
    return NextResponse.json({ error: "Missing listing id or pricing." }, { status: 400 });
  }
  if (ownerPrice <= 0) {
    return NextResponse.json({ error: "Invalid owner price." }, { status: 400 });
  }

  const { data: readyStay, error: readyStayError } = await supabase
    .from("ready_stays")
    .select("id, owner_id, check_in, check_out, expires_at, status, points, guest_price_per_point_cents, founding_bonus_per_point_cents, verification_submitted_at, created_at")
    .eq("id", readyStayId)
    .maybeSingle();

  if (readyStayError || !readyStay || readyStay.owner_id !== user.id) {
    return NextResponse.json({ error: "Listing not found." }, { status: 404 });
  }

  if (hasReadyStayExpiredBookingWindow({ check_out: readyStay.check_out, expires_at: readyStay.expires_at })) {
    return NextResponse.json({ error: "This Ready Stay has expired and can no longer be repriced or republished." }, { status: 409 });
  }

  if (["sold", "removed", "expired"].includes(readyStay.status)) {
    return NextResponse.json({ error: "This listing can no longer be repriced." }, { status: 400 });
  }

  const minOwnerCents = GLOBAL_MIN_OWNER_CENTS;

  if (ownerPrice < minOwnerCents) {
    return NextResponse.json(
      {
        error: `Owner price below minimum. Minimum is $${(minOwnerCents / 100).toFixed(2)}/pt.`,
      },
      { status: 400 },
    );
  }

  const guestPrice = readyStay.guest_price_per_point_cents;
  let ownerBonus: FoundingOwnerBonusFields | null = null;
  if (readyStay.founding_bonus_per_point_cents == null) {
    const { data, error } = await supabase.from("owners")
      .select("founding_owner_bonus_cents_per_point, founding_owner_bonus_started_at, founding_owner_bonus_expires_at")
      .eq("user_id", user.id).maybeSingle();
    if (error) return NextResponse.json({ error: "Unable to verify the Founders bonus for this listing." }, { status: 500 });
    ownerBonus = data;
  }
  const bonusPerPointCents = resolveReadyStayCommittedBonusPerPointCents({
    committedBonusCents: readyStay.founding_bonus_per_point_cents,
    owner: ownerBonus,
    verificationSubmittedAt: readyStay.verification_submitted_at,
    createdAt: readyStay.created_at,
    fallbackAt: new Date(),
  });
  const rateValidation = validateReadyStayRates({
    guestPricePerPointCents: Number(guestPrice),
    ownerBaseRatePerPointCents: ownerPrice,
    foundingBonusPerPointCents: bonusPerPointCents,
  });
  if (!rateValidation.valid) {
    return NextResponse.json({ error: "Owner base and Founders bonus exceed this listing's saved guest price." }, { status: 400 });
  }

  const { error: updateError } = await supabase
    .from("ready_stays")
    .update({
      owner_price_per_point_cents: ownerPrice,
    })
    .eq("id", readyStayId)
    .eq("owner_id", user.id);

  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 400 });
  }

  return NextResponse.json({ ok: true, id: readyStayId });
}
