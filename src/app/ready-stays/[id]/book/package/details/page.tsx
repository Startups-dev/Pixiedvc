import { redirect } from "next/navigation";

import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { getCanonicalResorts } from "@/lib/resorts/getResorts";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { getCurrentUserAdminState } from "@/lib/admin";
import { getReadyStayGuestTotalCents } from "@/lib/ready-stays/test-pricing";
import { canAuthenticatedUserContinueReadyStayBooking } from "@/lib/ready-stays/booking-access";
import BookingFlowMountedClient from "./BookingFlowMountedClient";

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ lock?: string }>;
};

function formatVillaType(room?: string | null) {
  if (!room) return "Villa";
  return room;
}

export default async function ReadyStayPackageDetailsPage({ params, searchParams }: PageProps) {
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

  const lockId = resolvedSearchParams.lock ?? "";

  const { isAdmin } = await getCurrentUserAdminState(supabase);
  const adminClient = getSupabaseAdminClient();
  if (!adminClient) {
    redirect(`/ready-stays/${id}/book`);
  }

  const { data: stay } = await adminClient
    .from("ready_stays")
    .select(
      "id, status, booking_request_id, lock_session_id, sold_booking_request_id, resort_id, check_in, check_out, points, room_type, guest_price_per_point_cents, is_test_listing, is_visible_publicly, test_guest_total_cents, slug, title, image_url, expires_at, locked_until, verification_status, owner:profiles!ready_stays_owner_id_fkey(owners!owners_user_id_fkey(lifecycle_status)), resorts(name, calculator_code)",
    )
    .eq("id", id)
    .in("status", ["active", "test"])
    .maybeSingle();

  if (!stay) {
    redirect(`/ready-stays/${id}/book`);
  }

  const bookingIdCandidate = lockId || stay.booking_request_id || stay.lock_session_id || "";
  const { data: bookingRequest } = bookingIdCandidate
    ? await adminClient
        .from("booking_requests")
        .select(
          "id, renter_id, check_in, check_out, total_points, primary_room, guest_total_cents",
        )
        .eq("id", bookingIdCandidate)
        .eq("renter_id", user.id)
        .maybeSingle()
    : { data: null as null };

  if (!bookingRequest?.id) {
    redirect(`/ready-stays/${id}/book`);
  }

  if (!canAuthenticatedUserContinueReadyStayBooking({
    stay,
    booking: bookingRequest,
    authenticatedUserId: user.id,
    suppliedLockId: bookingIdCandidate,
    isAdmin,
  })) {
    redirect(`/ready-stays/${id}/book`);
  }

  const calculatorCode = stay.resorts?.calculator_code as string | undefined;
  const resortName = (stay.resorts?.name as string | undefined) ?? "DVC Resort";
  const prefill = {
    resortId: calculatorCode ?? stay.resort_id,
    resortName,
    villaType: formatVillaType(bookingRequest?.primary_room ?? stay.room_type),
    checkIn: bookingRequest?.check_in ?? stay.check_in ?? "",
    checkOut: bookingRequest?.check_out ?? stay.check_out ?? "",
    points: Number(bookingRequest?.total_points ?? stay.points ?? 0),
    estCash: Number(
      bookingRequest?.guest_total_cents != null
        ? Number(bookingRequest.guest_total_cents) / 100
        : getReadyStayGuestTotalCents(stay) / 100,
    ),
  };

  const resorts = await getCanonicalResorts(supabase, {
    select: "id, name, slug",
  });

  return (
    <div className="min-h-screen bg-surface text-ink">
      <main className="mx-auto max-w-5xl px-6 py-20">
        <BookingFlowMountedClient
          prefill={prefill}
          resorts={resorts}
          readyStayId={id}
          bookingId={bookingRequest.id}
        />
      </main>
    </div>
  );
}
