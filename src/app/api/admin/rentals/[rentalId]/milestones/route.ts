import { NextRequest, NextResponse } from "next/server";

import { createSupabaseServerClient } from "@/lib/supabase-server";
import { emailIsAllowedForAdmin } from "@/lib/admin-emails";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { calculatePayoutAmountCents, getPayoutStageForMilestone } from "@/lib/owner-portal";
import { maybeEnrollOwnerRewardsForRental, recordOwnerCompletedRental } from "@/lib/owner-rewards";
import { getAffiliateCommissionPayoutHoldReason } from "@/lib/affiliate-conversions";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ rentalId: string }> },
) {
  const { rentalId } = await params;
  const authClient = await createSupabaseServerClient();
  const {
    data: { user },
  } = await authClient.auth.getUser();

  if (!user || !emailIsAllowedForAdmin(user.email)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const payload = await request.json();
  const { code, status, occurred_at, evidence_note } = payload ?? {};

  if (!code || !status) {
    return NextResponse.json({ error: "Missing milestone details" }, { status: 400 });
  }
  if (code === "check_in" && status === "completed" && (typeof evidence_note !== "string" || evidence_note.trim().length < 8)) {
    return NextResponse.json({ error: "Add an admin note identifying the source of actual guest check-in verification." }, { status: 400 });
  }

  const client = getSupabaseAdminClient() ?? authClient;

  const { data: rental } = await client
    .from("rentals")
    .select("id, owner_user_id, owner_id, points_required, rental_amount_cents, match_id")
    .eq("id", rentalId)
    .maybeSingle();

  if (!rental) {
    return NextResponse.json({ error: "Rental not found" }, { status: 404 });
  }

  const { data: existingMilestone } = await client
    .from("rental_milestones")
    .select("status, meta")
    .eq("rental_id", rentalId)
    .eq("code", code)
    .maybeSingle();

  const wasCompleted = existingMilestone?.status === "completed";

  const checkedAt = code === "check_in" && status === "completed" ? new Date().toISOString() : occurred_at ?? new Date().toISOString();
  const oldMeta = existingMilestone?.meta && typeof existingMilestone.meta === "object" && !Array.isArray(existingMilestone.meta)
    ? existingMilestone.meta as Record<string, unknown> : {};
  const meta = code === "check_in" && status === "completed" ? {
    ...oldMeta,
    affiliate_checkin_verification: {
      verified_by: user.id,
      verified_at: checkedAt,
      evidence_note: evidence_note.trim().slice(0, 1000),
    },
  } : oldMeta;

  const { error } = await client
    .from("rental_milestones")
    .upsert({
      rental_id: rentalId,
      code,
      status,
      occurred_at: checkedAt,
      meta,
    })
    .eq("rental_id", rentalId)
    .eq("code", code);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  if (code === "check_in" && status === "completed") {
    let bookingId: string | null = null;
    if (typeof rental.match_id === "string") {
      const { data: match } = await client.from("booking_matches").select("booking_id").eq("id", rental.match_id).maybeSingle();
      bookingId = match?.booking_id ?? null;
    }
    if (!bookingId) {
      const { data: readyStay } = await client.from("ready_stays").select("booking_request_id, sold_booking_request_id")
        .eq("rental_id", rentalId).limit(2).maybeSingle();
      bookingId = readyStay?.sold_booking_request_id ?? readyStay?.booking_request_id ?? null;
    }
    if (bookingId) {
      const holdReason = await getAffiliateCommissionPayoutHoldReason(client, bookingId);
      if (holdReason === "guest_payment_not_fully_paid") {
        // The attestation remains recorded. The writer can recognize it if a
        // paid Ready Stay conversion is created later; it is not payable now.
      } else if (holdReason) {
        await client.from("affiliate_conversions").update({
          status: "pending", payout_hold_reason: holdReason,
          payout_hold_set_by: user.id, payout_hold_set_at: new Date().toISOString(),
        }).eq("booking_request_id", bookingId).eq("commission_method", "fixed_ready_stay").is("payout_run_id", null);
      } else {
        await client.from("affiliate_conversions").update({
          commission_check_in_verified_at: checkedAt,
          commission_check_in_verified_by: user.id,
        }).eq("booking_request_id", bookingId).eq("commission_method", "fixed_ready_stay").is("payout_run_id", null);
      }
    }
  }

  if (status === "completed") {
    const stage = getPayoutStageForMilestone(code);
    if (stage) {
      const amountCents = calculatePayoutAmountCents(rental.rental_amount_cents, stage);
      await client
        .from("payout_ledger")
        .upsert({
          rental_id: rentalId,
          owner_user_id: rental.owner_user_id,
          stage,
          amount_cents: amountCents,
          status: "eligible",
          eligible_at: new Date().toISOString(),
        })
        .eq("rental_id", rentalId)
        .eq("stage", stage);

      if (stage === 30) {
        await client
          .from("notifications")
          .insert({
            user_id: rental.owner_user_id,
            type: "final_payout_eligible",
            title: "Final payout now eligible",
            body: "Check-out is complete. Your final payout is now eligible for release.",
            link: "/owner/payouts",
          });
      }
    }

    if (code === "check_out") {
      const { error: enrollError } = await maybeEnrollOwnerRewardsForRental({
        adminClient: client,
        rentalId,
      });

      if (enrollError) {
        console.error("[owner-rewards] enrollment failed", {
          message: enrollError.message,
          rental_id: rentalId,
        });
      }

      if (!wasCompleted) {
        const pointsRequired = Number(rental.points_required ?? 0);
        if (Number.isFinite(pointsRequired) && pointsRequired > 0 && rental.owner_id) {
          const { error: statsError } = await recordOwnerCompletedRental({
            adminClient: client,
            ownerId: rental.owner_id,
            pointsRequired,
          });

          if (statsError) {
            console.error("[owner-rewards] failed to update stats", {
              message: statsError.message,
              rental_id: rentalId,
              owner_id: rental.owner_id,
            });
          }
        }
      }
    }
  }

  return NextResponse.json({ ok: true });
}
