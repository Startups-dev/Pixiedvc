import type { SupabaseClient } from "@supabase/supabase-js";

import { getActiveFoundingOwnerBonusCents, type FoundingOwnerBonusFields } from "@/lib/founding-owner-bonus";
import { calculatePayoutAmountCents } from "@/lib/owner-portal";
import { getOwnerRentalStatusLabel, getOwnerReadyStayStatusLabel } from "@/lib/owner/status-labels";
import { calculateReadyStayPayoutBreakdown } from "@/lib/ready-stays/payout-calculation";

type Rental = {
  id: string;
  owner_user_id: string;
  match_id: string | null;
  booking_request_id?: string | null;
  resort_code: string | null;
  check_in: string | null;
  check_out: string | null;
  points_required: number | null;
  rental_amount_cents: number | null;
  owner_base_rate_per_point_cents: number | null;
  owner_founding_bonus_per_point_cents?: number | null;
  owner_rate_per_point_cents: number | null;
  owner_total_cents: number | null;
  status: string;
  rental_milestones?: { code: string; status: string }[] | null;
};

type ReadyStay = {
  id: string;
  rental_id: string;
  status: string;
  verification_status: string | null;
  verification_submitted_at: string | null;
  booking_request_id?: string | null;
  sold_booking_request_id?: string | null;
  founding_bonus_per_point_cents: number | null;
  check_in: string | null;
  check_out: string | null;
  points: number | null;
  owner_price_per_point_cents: number | null;
  resorts: { name: string | null } | { name: string | null }[] | null;
};

type Payout = {
  id: string;
  rental_id: string;
  stage: number;
  amount_cents: number;
  status: string;
  released_at: string | null;
};

type Match = {
  id: string;
  booking_id: string | null;
  created_at: string | null;
  booking: {
    check_in: string | null;
    check_out: string | null;
    total_points: number | null;
    primary_resort: { name: string | null } | { name: string | null }[] | null;
  } | null;
};

export type FoundersBonusHistoryRow = {
  id: string;
  rentalId: string | null;
  detailHref: string;
  resortLabel: string;
  checkIn: string | null;
  checkOut: string | null;
  points: number | null;
  basePayoutCents: number | null;
  bonusCents: number | null;
  totalPayoutCents: number | null;
  reservationStatus: string;
  paymentStatus: string;
  kind: "confirmed" | "estimated";
  paidBonusCents: number | null;
  awaitingBonusCents: number | null;
  isCancelled: boolean;
  hasRefundOrReversal: boolean;
};

export type FoundersBonusHistoryReport = {
  rows: FoundersBonusHistoryRow[];
  paidCents: number | null;
  awaitingCents: number | null;
  estimatedCents: number | null;
  currency: "USD";
  refundHistoryAvailable: boolean;
};

type BuildInput = {
  userId: string;
  ownerBonus: FoundingOwnerBonusFields | null;
  rentals: Rental[];
  readyStays: ReadyStay[];
  payouts: Payout[];
  matches: Match[];
  refundOrReversalRentalIds?: Set<string>;
  refundHistoryAvailable?: boolean;
};

function validCents(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function validPoints(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function relationName(value: { name: string | null } | { name: string | null }[] | null | undefined) {
  return Array.isArray(value) ? value[0]?.name ?? null : value?.name ?? null;
}

function stageBonusCents(totalPayoutCents: number, bonusCents: number, stage: 70 | 30) {
  const baseWithoutBonus = Math.max(0, totalPayoutCents - bonusCents);
  return Math.max(
    0,
    calculatePayoutAmountCents(totalPayoutCents, stage) - calculatePayoutAmountCents(baseWithoutBonus, stage),
  );
}

function summarizePayment(params: {
  bonusCents: number | null;
  totalPayoutCents: number | null;
  payouts: Payout[];
  cancelled: boolean;
  hasRefundOrReversal: boolean;
  refundHistoryAvailable: boolean;
}) {
  const { bonusCents, totalPayoutCents, payouts, cancelled, hasRefundOrReversal, refundHistoryAvailable } = params;
  if (bonusCents === null) {
    return { paid: null, awaiting: null, status: "Bonus amount unavailable" };
  }
  if (bonusCents === 0) {
    return { paid: 0, awaiting: 0, status: cancelled ? "Cancelled" : "No Founders bonus" };
  }
  if (hasRefundOrReversal) return { paid: null, awaiting: null, status: "Payment adjustment · bonus unavailable" };
  if (!refundHistoryAvailable) return { paid: null, awaiting: null, status: "Refund/reversal history unavailable" };
  if (!validCents(totalPayoutCents)) {
    return { paid: null, awaiting: null, status: "Payout amount unavailable" };
  }

  const seenStages = new Set<number>();
  let paid = 0;
  let hasPaymentIssue = false;
  for (const payout of payouts) {
    if (payout.stage !== 70 && payout.stage !== 30) continue;
    if (seenStages.has(payout.stage) || !validCents(payout.amount_cents)) {
      return { paid: null, awaiting: null, status: "Payout history incomplete" };
    }
    seenStages.add(payout.stage);
    if (payout.status === "released") {
      const expected = calculatePayoutAmountCents(totalPayoutCents, payout.stage);
      if (payout.amount_cents !== expected) {
        return { paid: null, awaiting: null, status: "Payout history incomplete" };
      }
      paid += stageBonusCents(totalPayoutCents, bonusCents, payout.stage);
    } else if (payout.status === "failed") {
      hasPaymentIssue = true;
    } else if (!["pending", "eligible"].includes(payout.status)) {
      return { paid: null, awaiting: null, status: "Payout history incomplete" };
    }
  }

  const paidCents = Math.min(paid, bonusCents);
  if (cancelled) {
    return { paid: paidCents, awaiting: 0, status: paidCents > 0 ? "Cancelled · payout released" : "Cancelled" };
  }
  const awaiting = Math.max(0, bonusCents - paidCents);
  if (hasPaymentIssue) return { paid: paidCents, awaiting, status: "Payment issue" };
  if (paidCents === bonusCents) return { paid: paidCents, awaiting: 0, status: "Paid" };
  if (paidCents > 0) return { paid: paidCents, awaiting, status: "Partially paid" };
  return { paid: 0, awaiting, status: "Awaiting payment" };
}

function sumRows(rows: FoundersBonusHistoryRow[], field: "paidBonusCents" | "awaitingBonusCents" | "bonusCents", kind?: FoundersBonusHistoryRow["kind"]) {
  const included = rows.filter((row) => (!kind || row.kind === kind) && (kind || row.kind === "confirmed"));
  if (included.some((row) => row[field] === null)) return null;
  return included.reduce((total, row) => total + (row[field] ?? 0), 0);
}

export function buildFoundersBonusHistory(input: BuildInput): FoundersBonusHistoryReport {
  const matchById = new Map(input.matches.map((match) => [match.id, match]));
  const payoutsByRentalId = new Map<string, Payout[]>();
  for (const payout of input.payouts) {
    const list = payoutsByRentalId.get(payout.rental_id) ?? [];
    list.push(payout);
    payoutsByRentalId.set(payout.rental_id, list);
  }

  const readyStayByRentalId = new Map(input.readyStays.map((stay) => [stay.rental_id, stay]));
  const rows: FoundersBonusHistoryRow[] = [];
  const seenRentalIds = new Set<string>();

  for (const rental of input.rentals) {
    const stay = readyStayByRentalId.get(rental.id);
    const match = rental.match_id ? matchById.get(rental.match_id) : null;
    if (stay && stay.status !== "sold") {
      const estimatePoints = validPoints(stay.points) ? stay.points : null;
      const estimateBaseRate = validCents(stay.owner_price_per_point_cents) ? stay.owner_price_per_point_cents : null;
      const estimateBonusRate = stay.founding_bonus_per_point_cents !== null && validCents(stay.founding_bonus_per_point_cents)
        ? stay.founding_bonus_per_point_cents
        : null;
      const estimate = estimatePoints && estimateBaseRate !== null && estimateBonusRate !== null
        ? calculateReadyStayPayoutBreakdown({
            points: estimatePoints,
            ownerBaseRatePerPointCents: estimateBaseRate,
            foundingBonusPerPointCents: estimateBonusRate,
            guestPricePerPointCents: 0,
          })
        : null;
      rows.push({
        id: `ready-stay:${stay.id}`,
        rentalId: rental.id,
        detailHref: `/owner/ready-stays/${stay.id}`,
        resortLabel: relationName(stay.resorts) ?? "Resort unavailable",
        checkIn: stay.check_in,
        checkOut: stay.check_out,
        points: estimatePoints,
        basePayoutCents: estimate?.ownerBaseTotalCents ?? null,
        bonusCents: estimate?.foundingBonusTotalCents ?? null,
        totalPayoutCents: estimate?.ownerTotalCents ?? null,
        reservationStatus: getOwnerReadyStayStatusLabel(stay.status, stay.verification_status),
        paymentStatus: "Estimated · not yet sold",
        kind: "estimated",
        paidBonusCents: 0,
        awaitingBonusCents: 0,
        isCancelled: false,
        hasRefundOrReversal: false,
      });
      seenRentalIds.add(rental.id);
      continue;
    }
    const points = validPoints(rental.points_required) ? rental.points_required : match?.booking?.total_points ?? null;
    const totalPayoutCents = validCents(rental.owner_total_cents)
      ? rental.owner_total_cents
      : validCents(rental.rental_amount_cents) ? rental.rental_amount_cents : null;
    const baseRate = validCents(rental.owner_base_rate_per_point_cents)
      ? rental.owner_base_rate_per_point_cents
      : stay && validCents(stay.owner_price_per_point_cents) ? stay.owner_price_per_point_cents : null;
    const basePayoutCents = points && baseRate !== null ? points * baseRate : null;

    let bonusRate: number | null = null;
    if (stay?.founding_bonus_per_point_cents !== null && stay?.founding_bonus_per_point_cents !== undefined) {
      bonusRate = validCents(stay.founding_bonus_per_point_cents) ? stay.founding_bonus_per_point_cents : null;
    } else if (rental.owner_founding_bonus_per_point_cents !== null && rental.owner_founding_bonus_per_point_cents !== undefined) {
      bonusRate = validCents(rental.owner_founding_bonus_per_point_cents) ? rental.owner_founding_bonus_per_point_cents : null;
    } else if (match?.created_at && input.ownerBonus) {
      bonusRate = getActiveFoundingOwnerBonusCents(input.ownerBonus, new Date(match.created_at));
    }

    const bonusCents = points && bonusRate !== null ? points * bonusRate : null;
    const cancelled = rental.status === "cancelled";
    const hasRefundOrReversal = input.refundOrReversalRentalIds?.has(rental.id) ?? false;
    const rentalPayouts = payoutsByRentalId.get(rental.id) ?? [];
    const hasConfirmationMilestone = (rental.rental_milestones ?? []).some((milestone) =>
      milestone.code === "disney_confirmation_uploaded" && milestone.status === "completed",
    );
    const confirmedRentalStatuses = new Set(["booked_pending_agreement", "booked", "stay_in_progress", "completed", "paid_70", "checked_out", "paid_balance"]);
    const isConfirmed = cancelled || Boolean(stay?.status === "sold") || hasConfirmationMilestone || confirmedRentalStatuses.has(rental.status) || rentalPayouts.some((payout) => payout.status === "eligible" || payout.status === "released");
    const payment = summarizePayment({
      bonusCents,
      totalPayoutCents,
      payouts: rentalPayouts,
      cancelled,
      hasRefundOrReversal,
      refundHistoryAvailable: input.refundHistoryAvailable ?? true,
    });
    const resortName = stay ? relationName(stay.resorts) : relationName(match?.booking?.primary_resort);
    const reservationStatus = stay
      ? getOwnerReadyStayStatusLabel(stay.status, stay.verification_status)
      : getOwnerRentalStatusLabel(rental.status);

    rows.push({
      id: stay ? `ready-stay:${stay.id}` : `rental:${rental.id}`,
      rentalId: rental.id,
      detailHref: stay ? `/owner/ready-stays/${stay.id}` : `/owner/rentals/${rental.id}`,
      resortLabel: resortName ?? rental.resort_code ?? "Resort unavailable",
      checkIn: stay?.check_in ?? match?.booking?.check_in ?? rental.check_in,
      checkOut: stay?.check_out ?? match?.booking?.check_out ?? rental.check_out,
      points,
      basePayoutCents,
      bonusCents,
      totalPayoutCents,
      reservationStatus,
      paymentStatus: isConfirmed ? payment.status : "Estimated · not confirmed",
      kind: isConfirmed ? "confirmed" : "estimated",
      paidBonusCents: isConfirmed ? payment.paid : 0,
      awaitingBonusCents: isConfirmed ? payment.awaiting : 0,
      isCancelled: cancelled,
      hasRefundOrReversal,
    });
    seenRentalIds.add(rental.id);
  }

  for (const stay of input.readyStays) {
    if (seenRentalIds.has(stay.rental_id)) continue;
    const isSubmitted = Boolean(stay.verification_submitted_at) || ["proof_uploaded", "submitted", "approved", "rejected"].includes(stay.verification_status ?? "");
    const isListed = ["active", "paused", "sold"].includes(stay.status);
    if (!isSubmitted && !isListed) continue;

    const points = validPoints(stay.points) ? stay.points : null;
    const baseRate = validCents(stay.owner_price_per_point_cents) ? stay.owner_price_per_point_cents : null;
    const bonusRate = stay.founding_bonus_per_point_cents !== null && validCents(stay.founding_bonus_per_point_cents)
      ? stay.founding_bonus_per_point_cents
      : null;
    const breakdown = points && baseRate !== null && bonusRate !== null
      ? calculateReadyStayPayoutBreakdown({
          points,
          ownerBaseRatePerPointCents: baseRate,
          foundingBonusPerPointCents: bonusRate,
          guestPricePerPointCents: 0,
        })
      : null;
    const isEstimate = stay.status !== "sold";
    const bonusCents = breakdown?.foundingBonusTotalCents ?? null;
    rows.push({
      id: `ready-stay:${stay.id}`,
      rentalId: stay.rental_id || null,
      detailHref: `/owner/ready-stays/${stay.id}`,
      resortLabel: relationName(stay.resorts) ?? "Resort unavailable",
      checkIn: stay.check_in,
      checkOut: stay.check_out,
      points,
      basePayoutCents: breakdown?.ownerBaseTotalCents ?? null,
      bonusCents,
      totalPayoutCents: isEstimate ? breakdown?.ownerTotalCents ?? null : null,
      reservationStatus: getOwnerReadyStayStatusLabel(stay.status, stay.verification_status),
      paymentStatus: isEstimate ? "Estimated · not paid" : "Payment record unavailable",
      kind: isEstimate ? "estimated" : "confirmed",
      paidBonusCents: isEstimate ? 0 : null,
      awaitingBonusCents: isEstimate ? 0 : null,
      isCancelled: false,
      hasRefundOrReversal: false,
    });
  }

  rows.sort((a, b) => (b.checkIn ?? "").localeCompare(a.checkIn ?? ""));
  const confirmedRows = rows.filter((row) => row.kind === "confirmed");
  const estimatedRows = rows.filter((row) => row.kind === "estimated");
  return {
    rows,
    paidCents: sumRows(confirmedRows, "paidBonusCents"),
    awaitingCents: sumRows(confirmedRows.filter((row) => !row.isCancelled), "awaitingBonusCents"),
    estimatedCents: sumRows(estimatedRows, "bonusCents", "estimated"),
    currency: "USD",
    refundHistoryAvailable: input.refundHistoryAvailable ?? true,
  };
}

type OwnerHistoryClient = SupabaseClient;

export async function loadOwnerFoundersBonusHistory(params: {
  client: OwnerHistoryClient;
  adminClient?: OwnerHistoryClient | null;
  userId: string;
}): Promise<FoundersBonusHistoryReport> {
  const { client, adminClient, userId } = params;
  const { data: rentals, error: rentalsError } = await client
    .from("rentals")
      .select("id, owner_user_id, match_id, booking_request_id, resort_code, check_in, check_out, points_required, rental_amount_cents, owner_base_rate_per_point_cents, owner_founding_bonus_per_point_cents, owner_rate_per_point_cents, owner_total_cents, status, rental_milestones(code, status)")
    .eq("owner_user_id", userId)
    .order("check_in", { ascending: false });
  if (rentalsError) throw rentalsError;

  const { data: payouts, error: payoutError } = await client
    .from("payout_ledger")
    .select("id, rental_id, stage, amount_cents, status, released_at")
    .eq("owner_user_id", userId);
  if (payoutError) throw payoutError;

  const { data: readyStays, error: readyStayError } = await client
    .from("ready_stays")
    .select("id, rental_id, status, verification_status, verification_submitted_at, booking_request_id, sold_booking_request_id, founding_bonus_per_point_cents, check_in, check_out, points, owner_price_per_point_cents, resorts(name)")
    .eq("owner_id", userId);
  if (readyStayError) throw readyStayError;

  const rentalRows = (rentals ?? []) as unknown as Rental[];
  const matchIds = [...new Set(rentalRows.map((rental) => rental.match_id).filter((id): id is string => Boolean(id)))];
  let { data: owner } = await client
    .from("owners")
    .select("id, founding_owner_bonus_cents_per_point, founding_owner_bonus_started_at, founding_owner_bonus_expires_at, founding_owner_granted_at, founding_owner_promotion_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (!owner) {
    const fallback = await client
      .from("owners")
      .select("id, founding_owner_bonus_cents_per_point, founding_owner_bonus_started_at, founding_owner_bonus_expires_at, founding_owner_granted_at, founding_owner_promotion_id")
      .eq("id", userId)
      .maybeSingle();
    owner = fallback.data;
  }

  let matchRows: Match[] = [];
  if (matchIds.length) {
    const ownerIds = [...new Set([userId, owner?.id].filter((value): value is string => Boolean(value)))];
    const { data, error } = await client
      .from("booking_matches")
      .select("id, booking_id, created_at, booking:booking_requests(check_in, check_out, total_points, primary_resort:resorts!booking_requests_primary_resort_id_fkey(name))")
      .in("id", matchIds)
      .in("owner_id", ownerIds);
    if (error) throw error;
    matchRows = (data ?? []) as unknown as Match[];
  }
  const matchById = new Map(matchRows.map((match) => [match.id, match]));

  const readyStayRows = (readyStays ?? []) as unknown as ReadyStay[];
  const bookingIds = [...new Set([
    ...rentalRows.map((rental) => rental.booking_request_id ?? null),
    ...matchRows.map((match) => match.booking_id ?? null),
    ...readyStayRows.map((stay) => stay.sold_booking_request_id ?? stay.booking_request_id ?? null),
  ].filter((id): id is string => Boolean(id)))];
  let refundOrReversalRentalIds = new Set<string>();
  let refundHistoryAvailable = Boolean(adminClient);
  if (adminClient && (matchIds.length || bookingIds.length)) {
    const financialQueries = await Promise.all([
      ...(matchIds.length ? [adminClient.from("transactions").select("match_id, booking_request_id, txn_type, status").in("match_id", matchIds)] : []),
      ...(bookingIds.length ? [adminClient.from("transactions").select("match_id, booking_request_id, txn_type, status").in("booking_request_id", bookingIds)] : []),
    ]);
    if (financialQueries.some((result) => result.error)) {
      refundHistoryAvailable = false;
    } else {
      const exceptionRows = financialQueries.flatMap((result) => result.data ?? []).filter((row) =>
        row.status === "refunded" || row.status === "cancelled" || row.txn_type === "manual_adjustment" || row.txn_type === "owner_payout",
      );
      const exceptionMatchIds = new Set(exceptionRows.map((row) => row.match_id).filter((id): id is string => Boolean(id)));
      const exceptionBookingIds = new Set(exceptionRows.map((row) => row.booking_request_id).filter((id): id is string => Boolean(id)));
      refundOrReversalRentalIds = new Set(rentalRows.filter((rental) => {
        const match = rental.match_id ? matchById.get(rental.match_id) : null;
        return Boolean(
          (rental.match_id && exceptionMatchIds.has(rental.match_id)) ||
          (match?.booking_id && exceptionBookingIds.has(match.booking_id)) ||
          (rental.booking_request_id && exceptionBookingIds.has(rental.booking_request_id)),
        );
      }).map((rental) => rental.id));
      for (const stay of readyStayRows) {
        const bookingId = stay.sold_booking_request_id ?? stay.booking_request_id;
        if (bookingId && exceptionBookingIds.has(bookingId)) refundOrReversalRentalIds.add(stay.rental_id);
      }
    }
  } else if (rentalRows.length > 0 || readyStayRows.length > 0) {
    refundHistoryAvailable = false;
  }

  return buildFoundersBonusHistory({
    userId,
    ownerBonus: owner,
    rentals: rentalRows,
    readyStays: readyStayRows,
    payouts: (payouts ?? []) as unknown as Payout[],
    matches: matchRows,
    refundOrReversalRentalIds,
    refundHistoryAvailable,
  });
}
