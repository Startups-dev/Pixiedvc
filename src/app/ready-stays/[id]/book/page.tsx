import { redirect } from "next/navigation";
import crypto from "crypto";

import { createSupabaseServerClient } from "@/lib/supabase-server";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { getReadyStayGuestTotalCents } from "@/lib/ready-stays/test-pricing";
import { isAdminOrPublicReadyStayRow, type ReadyStayVisibilityRow } from "@/lib/ready-stays/visibility";
import { getCurrentUserAdminState } from "@/lib/admin";
import { attachBookingAttribution } from "@/lib/booking-attribution";
import { Card } from "@pixiedvc/design-system";


export default async function ReadyStayBookPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ lock?: string }>;
}) {
  const [{ id }, resolvedSearchParams] = await Promise.all([
    params,
    searchParams ?? Promise.resolve({ lock: undefined } as { lock?: string }),
  ]);
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(`/login?redirect=/ready-stays/${id}/book`);
  }

  const { isAdmin } = await getCurrentUserAdminState(supabase);
  const adminClient = getSupabaseAdminClient();
  if (!adminClient) {
    return (
      <main className="mx-auto max-w-2xl px-6 py-12">
        <Card className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-700 shadow-sm">
          Booking is temporarily unavailable. Please try again shortly.
        </Card>
      </main>
    );
  }

  const { data: stay } = await adminClient
    .from("ready_stays")
    .select(
      "id, status, owner_id, rental_id, resort_id, check_in, check_out, points, room_type, calculator_room_code, calculator_view_code, guest_price_per_point_cents, is_test_listing, is_visible_publicly, test_guest_total_cents, locked_until, lock_session_id, booking_request_id, sold_booking_request_id, slug, title, image_url, expires_at, verification_status, owner:profiles!ready_stays_owner_id_fkey(owners!owners_user_id_fkey(lifecycle_status))",
    )
    .eq("id", id)
    .in("status", ["active", "test"])
    .maybeSingle();

  const now = new Date();
  if (!stay) redirect("/ready-stays");
  const lockedUntil = stay.locked_until ? new Date(stay.locked_until) : null;
  const activeLock = Boolean(lockedUntil && lockedUntil > now && stay.lock_session_id);
  const lockMatches = Boolean(activeLock && resolvedSearchParams.lock && resolvedSearchParams.lock === stay.lock_session_id);
  const publicListingEligible = isAdminOrPublicReadyStayRow(stay as ReadyStayVisibilityRow, isAdmin);
  let currentUserOwnsActiveLock = false;

  // Public visibility normally rejects locked inventory. A lock holder may
  // continue only after the server verifies an existing booking row belongs
  // to this authenticated user and is linked from this exact Ready Stay.
  if (!publicListingEligible && activeLock && stay.booking_request_id && stay.booking_request_id === stay.lock_session_id) {
    const { data: lockBooking } = await adminClient
      .from("booking_requests")
      .select("id, renter_id")
      .eq("id", stay.booking_request_id)
      .maybeSingle();
    currentUserOwnsActiveLock = Boolean(lockBooking?.id && lockBooking.renter_id === user.id);
  }

  const eligibleWithoutTemporaryLock = stay
    ? isAdminOrPublicReadyStayRow({ ...(stay as ReadyStayVisibilityRow), locked_until: null }, isAdmin)
    : false;
  if (!eligibleWithoutTemporaryLock || stay.sold_booking_request_id || (!publicListingEligible && !currentUserOwnsActiveLock)) {
    redirect("/ready-stays");
  }

  if (activeLock && stay.lock_session_id) {
    if (lockMatches) {
      const { data: existingBooking } = await adminClient
        .from("booking_requests")
        .select("id, renter_id")
        .eq("id", stay.lock_session_id)
        .maybeSingle();
      if (existingBooking?.id && existingBooking.renter_id === user.id) {
        await attachBookingAttribution(existingBooking.id, { source: "ready_stay", client: adminClient });
      redirect(`/ready-stays/${id}/book/package?lock=${encodeURIComponent(existingBooking.id)}`);
      }
    }
    if (!lockMatches) {
      if (stay.booking_request_id) {
        const { data: linkedBooking } = await adminClient
          .from("booking_requests")
          .select("id, renter_id")
          .eq("id", stay.booking_request_id)
          .maybeSingle();
        if (linkedBooking?.id && linkedBooking.renter_id === user.id) {
          await attachBookingAttribution(linkedBooking.id, { source: "ready_stay", client: adminClient });
          redirect(`/ready-stays/${id}/book/package?lock=${encodeURIComponent(linkedBooking.id)}`);
        }
      }
      const { data: lockBooking } = await adminClient
        .from("booking_requests")
        .select("id, renter_id")
        .eq("id", stay.lock_session_id)
        .maybeSingle();
      if (lockBooking?.id && lockBooking.renter_id === user.id) {
        await attachBookingAttribution(lockBooking.id, { source: "ready_stay", client: adminClient });
        redirect(`/ready-stays/${id}/book?lock=${encodeURIComponent(stay.lock_session_id)}`);
      }
      return (
        <main className="mx-auto max-w-2xl px-6 py-12">
          <Card className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-700 shadow-sm">
            This stay is currently being reserved by another guest. Please try again shortly.
          </Card>
        </main>
      );
    }
  }

  let lockSessionId = stay.lock_session_id;

  if (!lockMatches) {
    lockSessionId = crypto.randomUUID();
    const lockUntil = new Date(now.getTime() + 15 * 60 * 1000).toISOString();

    const lockUpdatePayload = {
      locked_until: lockUntil,
      lock_session_id: lockSessionId,
    };

    const { data: unlockedStay, error: unlockedError } = await adminClient
      .from("ready_stays")
      .update(lockUpdatePayload)
      .eq("id", stay.id)
      .in("status", ["active", "test"])
      .is("locked_until", null)
      .select("id")
      .maybeSingle();

    if (unlockedError) {
      console.error("[ready-stays/book] lock update (null lock) failed", {
        ready_stay_id: stay.id,
        message: unlockedError.message,
        code: unlockedError.code,
        details: unlockedError.details,
        hint: unlockedError.hint,
      });
    }

    let lockedStay = unlockedStay;
    if (!lockedStay) {
      const { data: expiredStay, error: expiredError } = await adminClient
        .from("ready_stays")
        .update(lockUpdatePayload)
        .eq("id", stay.id)
        .in("status", ["active", "test"])
        .lt("locked_until", now.toISOString())
        .select("id")
        .maybeSingle();

      if (expiredError) {
        console.error("[ready-stays/book] lock update (expired lock) failed", {
          ready_stay_id: stay.id,
          message: expiredError.message,
          code: expiredError.code,
          details: expiredError.details,
          hint: expiredError.hint,
        });
      }

      lockedStay = expiredStay;
    }

    if (!lockedStay) {
      return (
        <main className="mx-auto max-w-2xl px-6 py-12">
          <Card className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-700 shadow-sm">
            This stay is currently being reserved by another guest. Please try again shortly.
          </Card>
        </main>
      );
    }
  }

  const { data: profile } = await adminClient
    .from("profiles")
    .select("full_name, email, phone, address_line1, address_line2, city, region, postal_code, country")
    .eq("id", user.id)
    .maybeSingle();

  const guestTotalCents = getReadyStayGuestTotalCents(stay);
  const primaryRoom = stay.calculator_room_code ?? stay.room_type;
  const primaryView = stay.calculator_view_code ?? null;

  const { data: existingBookingRequest } = await adminClient
    .from("booking_requests")
    .select("id")
    .eq("id", lockSessionId)
    .eq("renter_id", user.id)
    .maybeSingle();

  let bookingError: { message?: string; code?: string; details?: string; hint?: string } | null = null;
  if (!existingBookingRequest?.id) {
    const bookingInsert = await adminClient.from("booking_requests").insert({
      id: lockSessionId,
      renter_id: user.id,
      primary_resort_id: stay.resort_id,
      check_in: stay.check_in,
      check_out: stay.check_out,
      total_points: stay.points,
      primary_room: primaryRoom,
      primary_view: primaryView,
      guest_total_cents: guestTotalCents,
      guest_rate_per_point_cents: stay.guest_price_per_point_cents,
      lead_guest_name: profile?.full_name ?? null,
      lead_guest_email: profile?.email ?? null,
      lead_guest_phone: profile?.phone ?? null,
      address_line1: profile?.address_line1 ?? null,
      address_line2: profile?.address_line2 ?? null,
      city: profile?.city ?? null,
      state: profile?.region ?? null,
      postal_code: profile?.postal_code ?? null,
      country: profile?.country ?? null,
      status: "submitted",
    });
    bookingError = bookingInsert.error;

    if (bookingInsert.error?.code === "23505") {
      let existingActiveBookingQuery = adminClient
        .from("booking_requests")
        .select("id")
        .eq("renter_id", user.id)
        .eq("primary_resort_id", stay.resort_id)
        .eq("check_in", stay.check_in)
        .eq("check_out", stay.check_out)
        .eq("total_points", stay.points)
        .eq("primary_room", primaryRoom)
        .in("status", ["draft", "submitted", "pending_match", "pending_owner"])
        .order("created_at", { ascending: false });
      existingActiveBookingQuery = primaryView
        ? existingActiveBookingQuery.eq("primary_view", primaryView)
        : existingActiveBookingQuery.is("primary_view", null);
      const { data: existingActiveBooking } = await existingActiveBookingQuery
        .maybeSingle();

      if (existingActiveBooking?.id) {
        lockSessionId = existingActiveBooking.id;
        bookingError = null;
        await attachBookingAttribution(existingActiveBooking.id, { source: "ready_stay", client: adminClient });
        const lockRefreshUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();
        await adminClient
          .from("ready_stays")
          .update({ lock_session_id: lockSessionId, locked_until: lockRefreshUntil })
          .eq("id", stay.id);
      }
    }
  }

  const bookingId = lockSessionId;

  if (existingBookingRequest?.id) {
    await attachBookingAttribution(existingBookingRequest.id, { source: "ready_stay", client: adminClient });
  } else if (!bookingError) {
    await attachBookingAttribution(bookingId, { source: "ready_stay", client: adminClient });
  }

  if (bookingError) {
    const rawError = bookingError as unknown as Record<string, unknown>;
    console.error("[ready-stays/book] booking request insert failed", {
      ready_stay_id: stay.id,
      booking_request_id: bookingId,
      renter_id: user.id,
      raw: rawError,
      raw_json: JSON.stringify(rawError),
      as_string: String(bookingError),
      message: bookingError.message,
      code: bookingError.code,
      details: bookingError.details,
      hint: bookingError.hint,
    });
    await adminClient
      .from("ready_stays")
      .update({ locked_until: null, lock_session_id: null })
      .eq("id", stay.id);
    return (
      <main className="mx-auto max-w-2xl px-6 py-12">
        <Card className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-700 shadow-sm">
          Booking could not be started. Please try again.
        </Card>
      </main>
    );
  }

  await adminClient
    .from("ready_stays")
    .update({
      booking_request_id: bookingId,
      lock_session_id: bookingId,
      locked_until: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", stay.id)
    .in("status", ["active", "test"]);

  const { error: commissionTermsError } = await adminClient.rpc(
    "snapshot_ready_stay_affiliate_commission_terms",
    { p_booking_request_id: bookingId, p_ready_stay_id: stay.id },
  );
  if (commissionTermsError) {
    console.error("[ready-stays/book] affiliate terms snapshot failed", {
      readyStayId: stay.id,
      bookingRequestId: bookingId,
      code: commissionTermsError.code,
    });
    return (
      <main className="mx-auto max-w-2xl px-6 py-12">
        <Card className="rounded-2xl border border-amber-200 bg-white p-6 text-sm text-slate-700 shadow-sm">
          We could not lock the commission terms for this booking yet. Please retry before continuing.
        </Card>
      </main>
    );
  }

  if (!resolvedSearchParams.lock || resolvedSearchParams.lock !== bookingId) {
    redirect(`/ready-stays/${id}/book?lock=${encodeURIComponent(bookingId)}`);
  }

  redirect(`/ready-stays/${id}/book/package?lock=${encodeURIComponent(bookingId)}`);
}
