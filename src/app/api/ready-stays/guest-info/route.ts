import { NextResponse } from "next/server";

import { guestInfoSchema } from "@pixiedvc/booking-form";

import { createSupabaseServerClient } from "@/lib/supabase-server";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { getReadyStayGuestTotalCents } from "@/lib/ready-stays/test-pricing";
import { getCurrentUserAdminState } from "@/lib/admin";
import { isAdminOrPublicReadyStayRow, type ReadyStayVisibilityRow } from "@/lib/ready-stays/visibility";
import { ensureGuestAgreementForBooking } from "@/server/contracts";
import { attachBookingAttribution } from "@/lib/booking-attribution";

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { isAdmin } = await getCurrentUserAdminState(supabase);

  if (!user) {
    return NextResponse.json({ error: "AUTH_REQUIRED" }, { status: 401 });
  }

  const adminClient = getSupabaseAdminClient();
  if (!adminClient) {
    return NextResponse.json({ error: "Booking is temporarily unavailable." }, { status: 503 });
  }

  const body = (await request.json().catch(() => null)) as
    | {
        readyStayId?: string;
        bookingId?: string;
        bookingPackageId?: string;
        guest?: unknown;
      }
    | null;

  const readyStayId = body?.readyStayId;
  if (!readyStayId) {
    return NextResponse.json({ error: "Missing booking reference." }, { status: 400 });
  }

  const parsed = guestInfoSchema.safeParse(body?.guest);
  if (!parsed.success) {
    return NextResponse.json({ error: "Guest information is invalid." }, { status: 400 });
  }

  const guest = parsed.data;
  const adultGuestRows = guest.adultGuests ?? [];
  const childGuestRows = guest.childGuests ?? [];
  const derivedAdults = 1 + adultGuestRows.length;
  const derivedYouths = childGuestRows.length;
  const providedAdults =
    typeof guest.adults === "number" && Number.isFinite(guest.adults) ? guest.adults : null;
  const providedYouths =
    typeof guest.youths === "number" && Number.isFinite(guest.youths) ? guest.youths : null;
  const requestedAdults = Math.max(derivedAdults, providedAdults ?? derivedAdults);
  const requestedYouths = Math.max(derivedYouths, providedYouths ?? derivedYouths);
  const expectedAdditionalGuests = Math.max(0, requestedAdults + requestedYouths - 1);
  const providedAdditionalGuests = adultGuestRows.length + childGuestRows.length;

  if (requestedAdults < 1 || requestedYouths < 0) {
    return NextResponse.json({ error: "Guest counts are invalid." }, { status: 400 });
  }

  if (providedAdditionalGuests !== expectedAdditionalGuests) {
    return NextResponse.json(
      { error: "Please add the remaining guest names to continue." },
      { status: 400 },
    );
  }

  if (
    childGuestRows.some(
      (row) =>
        typeof row.age !== "number" ||
        !Number.isFinite(row.age) ||
        row.age < 0 ||
        row.age > 17,
    )
  ) {
    return NextResponse.json({ error: "Child age is required." }, { status: 400 });
  }

  const { data: stay } = await adminClient
    .from("ready_stays")
    .select(
      "id, owner_id, rental_id, resort_id, check_in, check_out, points, room_type, calculator_room_code, calculator_view_code, guest_price_per_point_cents, is_test_listing, is_visible_publicly, test_guest_total_cents, status, booking_request_id, slug, title, image_url, expires_at, locked_until, verification_status, owner:profiles!ready_stays_owner_id_fkey(owners!owners_user_id_fkey(lifecycle_status))",
    )
    .eq("id", readyStayId)
    .in("status", ["active", "test"])
    .maybeSingle();

  if (!stay || !isAdminOrPublicReadyStayRow(stay as ReadyStayVisibilityRow, isAdmin)) {
    return NextResponse.json({ error: "Ready Stay is no longer active." }, { status: 404 });
  }

  const requestedBookingId = (body?.bookingPackageId ?? body?.bookingId ?? "").trim();
  const stayBookingId = (stay.booking_request_id ?? "").trim();
  let bookingId = "";

  if (requestedBookingId) {
    const { data: requestedBooking } = await adminClient
      .from("booking_requests")
      .select("id, renter_id")
      .eq("id", requestedBookingId)
      .maybeSingle();

    if (!requestedBooking?.id || (requestedBooking.renter_id && requestedBooking.renter_id !== user.id)) {
      return NextResponse.json({ error: "BOOKING_PACKAGE_NOT_FOUND" }, { status: 404 });
    }
    bookingId = requestedBooking.id;
  } else if (stayBookingId) {
    const { data: linkedBooking } = await adminClient
      .from("booking_requests")
      .select("id, renter_id")
      .eq("id", stayBookingId)
      .maybeSingle();

    if (!linkedBooking?.id || (linkedBooking.renter_id && linkedBooking.renter_id !== user.id)) {
      return NextResponse.json({ error: "BOOKING_PACKAGE_NOT_FOUND" }, { status: 404 });
    }
    bookingId = linkedBooking.id;
  } else {
    return NextResponse.json({ error: "BOOKING_PACKAGE_ID_REQUIRED" }, { status: 400 });
  }

  const middleInitial = guest.leadMiddleInitial?.trim() ?? "";
  const middleToken = middleInitial
    ? middleInitial.endsWith(".")
      ? middleInitial
      : `${middleInitial}.`
    : "";
  const leadGuestName = [
    guest.leadTitle,
    guest.leadFirstName,
    middleToken,
    guest.leadLastName,
    guest.leadSuffix,
  ]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  const adults = requestedAdults;
  const youths = requestedYouths;

  const bookingUpdateBase = {
    primary_resort_id: stay.resort_id,
    primary_room: stay.calculator_room_code ?? stay.room_type,
    primary_view: stay.calculator_view_code ?? null,
    check_in: stay.check_in,
    check_out: stay.check_out,
    total_points: stay.points,
    guest_rate_per_point_cents: stay.guest_price_per_point_cents,
    guest_total_cents: getReadyStayGuestTotalCents(stay),
    lead_guest_name: leadGuestName,
    lead_guest_email: guest.email,
    lead_guest_phone: guest.phone,
    address_line1: guest.address,
    city: guest.city,
    state: guest.region,
    postal_code: guest.postalCode,
    country: guest.country,
    marketing_source: guest.referralSource ?? null,
    comments: guest.comments ?? null,
    adults,
    youths,
    renter_id: user.id,
    updated_at: new Date().toISOString(),
  };

  const bookingUpdateWithNameParts = {
    ...bookingUpdateBase,
    lead_guest_title: guest.leadTitle?.trim() || null,
    lead_guest_middle_initial: middleInitial || null,
    lead_guest_suffix: guest.leadSuffix?.trim() || null,
  };

  const performBookingUpdate = (payload: Record<string, unknown>) =>
    adminClient
      .from("booking_requests")
      .update(payload)
      .eq("id", bookingId)
      .or(`renter_id.eq.${user.id},renter_id.is.null`);

  let { error: updateError } = await performBookingUpdate(bookingUpdateWithNameParts);

  if (updateError) {
    const message = updateError.message ?? "";
    const missingLeadNamePartColumn =
      message.includes("lead_guest_title") ||
      message.includes("lead_guest_middle_initial") ||
      message.includes("lead_guest_suffix");
    if (missingLeadNamePartColumn) {
      const fallbackResult = await performBookingUpdate(bookingUpdateBase);
      updateError = fallbackResult.error;
    }
  }

  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 400 });
  }

  await attachBookingAttribution(bookingId, { source: "guest_package", client: adminClient });

  const { error: readyStayLockError } = await adminClient
    .from("ready_stays")
    .update({
      booking_request_id: bookingId,
      lock_session_id: bookingId,
      locked_until: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", readyStayId);
  if (readyStayLockError) {
    return NextResponse.json({ error: "Unable to preserve the booking's Ready Stay terms." }, { status: 503 });
  }

  const { error: commissionSnapshotError } = await adminClient.rpc(
    "snapshot_ready_stay_affiliate_commission_terms",
    { p_booking_request_id: bookingId, p_ready_stay_id: readyStayId },
  );
  if (commissionSnapshotError) {
    console.error("[ready-stay-affiliate-terms] snapshot failed", {
      bookingRequestId: bookingId,
      readyStayId,
      code: commissionSnapshotError.code,
    });
    return NextResponse.json({ error: "Unable to lock the affiliate commission terms. Please retry before payment." }, { status: 503 });
  }

  await adminClient.from("booking_request_guests").delete().eq("booking_id", bookingId);

  const adultRows = adultGuestRows.map((g) => ({
    booking_id: bookingId,
    title: g.title ?? null,
    first_name: g.firstName,
    last_name: g.lastName,
    email: null,
    phone: null,
    age_category: "adult",
    age: null,
  }));

  const childRows = childGuestRows.map((g) => ({
    booking_id: bookingId,
    title: g.title ?? null,
    first_name: g.firstName,
    last_name: g.lastName,
    email: null,
    phone: null,
    age_category: "youth",
    age: g.age ?? null,
  }));

  const rows = [...adultRows, ...childRows];
  if (rows.length) {
    const { error: guestInsertError } = await adminClient.from("booking_request_guests").insert(rows);
    if (guestInsertError) {
      return NextResponse.json({ error: guestInsertError.message }, { status: 400 });
    }
  }

  let { data: ownerRecord } = await adminClient
    .from("owners")
    .select("id, user_id")
    .eq("id", stay.owner_id)
    .maybeSingle();

  if (!ownerRecord) {
    const { data: fallbackOwner } = await adminClient
      .from("owners")
      .select("id, user_id")
      .eq("user_id", stay.owner_id)
      .maybeSingle();
    ownerRecord = fallbackOwner ?? null;
  }

  if (!ownerRecord && stay.rental_id) {
    const { data: rentalOwner } = await adminClient
      .from("rentals")
      .select("owner_user_id")
      .eq("id", stay.rental_id)
      .maybeSingle();
    if (rentalOwner?.owner_user_id) {
      const { data: ownerFromRental } = await adminClient
        .from("owners")
        .select("id, user_id")
        .eq("user_id", rentalOwner.owner_user_id)
        .maybeSingle();
      ownerRecord = ownerFromRental ?? null;
    }
  }

  if (!ownerRecord) {
    return NextResponse.json({ error: "Owner record not found." }, { status: 400 });
  }

  const contract = await ensureGuestAgreementForBooking({
    supabase: adminClient,
    ownerId: ownerRecord.id,
    bookingRequestId: bookingId,
    rentalId: stay.rental_id,
  });

  if (!contract?.guestAcceptToken) {
    return NextResponse.json({ error: "Agreement could not be prepared." }, { status: 400 });
  }

  return NextResponse.json({
    ok: true,
    agreementPath: `/ready-stays/${readyStayId}/agreement?lock=${encodeURIComponent(bookingId)}`,
  });
}
