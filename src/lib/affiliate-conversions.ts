import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { calculateAffiliateServiceRevenue } from '@/lib/affiliate-service-revenue';
import { resolveAffiliateBookingMilestone } from '@/lib/affiliate-booking-eligibility';
import { getSupabaseAdminClient } from '@/lib/supabase-admin';

type AffiliateConversionSource =
  | 'owner_match_confirmation'
  | 'owner_rental_confirmation'
  | 'ready_stay_transfer'
  | 'stripe_deposit'
  | 'stripe_full_payment'
  | 'deposit_success'
  | 'deposit_confirm'
  | 'admin_manual_status'
  | string;

type EnsureAffiliateConversionInput = {
  bookingRequestId: string;
  source: AffiliateConversionSource;
  rentalId?: string | null;
  confirmedAt?: string | null;
  client?: SupabaseClient;
};

type EnsureAffiliateConversionResult =
  | {
      created: true;
      eligible: boolean;
      conversionId: string;
      reason: 'created' | `review_required:${string}`;
    }
  | {
      created: false;
      eligible: true;
      conversionId: string;
      reason: 'existing' | 'updated_existing';
    }
  | {
      created: false;
      eligible: false;
      conversionId?: string;
      reason: string;
    };

type BookingRow = {
  id: string;
  renter_id?: string | null;
  affiliate_id?: string | null;
  affiliate_click_id?: string | null;
  visitor_session_row_id?: string | null;
  visitor_session_id?: string | null;
  visitor_id?: string | null;
  referral_code?: string | null;
  deposit_due?: number | null;
  deposit_paid?: number | null;
  status?: string | null;
  payment_status?: string | null;
  owner_transfer_confirmed_at?: string | null;
  disney_confirmation_number?: string | null;
};

type AffiliateRow = {
  id: string;
  auth_user_id?: string | null;
  status: string | null;
  commission_rate: number | null;
};

type ExistingConversionRow = {
  id: string;
  affiliate_id: string | null;
  lead_id: string | null;
  booking_request_id: string | null;
  status: string | null;
  booking_amount_usd: number | null;
  commission_rate: number | null;
  commission_amount_usd: number | null;
  confirmed_at: string | null;
  conversion_source?: string | null;
  rental_id?: string | null;
  confirmed_event?: string | null;
  eligibility_confirmed_at?: string | null;
  booking_amount_source?: string | null;
};

const BLOCKED_AFFILIATE_STATUSES = new Set([
  'suspended',
  'rejected',
  'declined',
  'denied',
  'inactive',
  'paused',
  'closed',
]);

const ELIGIBLE_AFFILIATE_STATUSES = new Set(['active', 'verified']);

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function normalizeStatus(value: string | null | undefined) {
  return (value ?? '').trim().toLowerCase();
}

async function getAcceptedContractGuestAmount(client: SupabaseClient, bookingRequestId: string) {
  const { data, error } = await client.from('contracts')
    .select('snapshot, guest_accepted_at')
    .eq('booking_request_id', bookingRequestId)
    .not('guest_accepted_at', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return { cents: null, currency: null, source: null, reason: 'accepted_contract_lookup_failed' };
  if (!data?.guest_accepted_at) return { cents: null, currency: null, source: null, reason: 'accepted_contract_missing' };
  const snapshot = data.snapshot as { summary?: { totalPayableByGuestCents?: unknown; currency?: unknown } } | null;
  const cents = asNumber(snapshot?.summary?.totalPayableByGuestCents);
  const currency = typeof snapshot?.summary?.currency === 'string' ? snapshot.summary.currency : null;
  if (cents == null || !Number.isSafeInteger(cents) || cents < 0) {
    return { cents: null, currency, source: null, reason: 'accepted_contract_amount_missing' };
  }
  if (!currency) return { cents, currency: null, source: 'accepted_contract_snapshot.totalPayableByGuestCents', reason: 'currency_unavailable' };
  return {
    cents,
    currency,
    source: 'accepted_contract_snapshot.totalPayableByGuestCents',
    reason: null,
  };
}

async function getLockedOwnerPayoutCents(client: SupabaseClient, bookingRequestId: string, readyStay: boolean) {
  if (readyStay) {
    const [submissionStays, soldStays] = await Promise.all([
      client.from('ready_stays').select('id, rental_id').eq('booking_request_id', bookingRequestId).limit(2),
      client.from('ready_stays').select('id, rental_id').eq('sold_booking_request_id', bookingRequestId).limit(2),
    ]);
    const stayError = submissionStays.error || soldStays.error;
    const stays = [...(submissionStays.data ?? []), ...(soldStays.data ?? [])]
      .filter((row, index, all) => all.findIndex((candidate) => candidate.id === row.id) === index);
    if (stayError || !stays || stays.length !== 1 || !stays[0]?.rental_id) {
      return { cents: null, source: null, conflict: Boolean(stayError || (stays?.length ?? 0) > 1) };
    }
    const { data: rental, error: rentalError } = await client.from('rentals')
      .select('id, owner_total_cents, rental_amount_cents').eq('id', stays[0].rental_id).maybeSingle();
    if (rentalError) return { cents: null, source: null, conflict: true };
    if (!rental) return { cents: null, source: null, conflict: false };
    const lockedOwnerTotal = rental.owner_total_cents == null ? null : Number(rental.owner_total_cents);
    const lockedRentalAmount = rental.rental_amount_cents == null ? null : Number(rental.rental_amount_cents);
    if (lockedOwnerTotal != null && lockedRentalAmount != null && lockedOwnerTotal !== lockedRentalAmount) {
      return { cents: null, source: null, conflict: true };
    }
    const cents = lockedOwnerTotal ?? lockedRentalAmount;
    if (cents == null || !Number.isSafeInteger(cents) || cents < 0) return { cents: null, source: null, conflict: false };
    return { cents, source: lockedOwnerTotal != null ? 'rentals.owner_total_cents' : 'rentals.rental_amount_cents', conflict: false };
  }

  const { data: matches, error: matchesError } = await client
    .from('booking_matches')
    .select('id, owner_total_cents')
    .eq('booking_id', bookingRequestId)
    .order('created_at', { ascending: false })
    .limit(5);
  if (matchesError) return { cents: null, source: null, conflict: true };

  const matchIds = (matches ?? []).map((row) => row.id).filter((id): id is string => typeof id === 'string');
  const rentalQuery = client.from('rentals').select('id, owner_total_cents, rental_amount_cents, match_id');
  const rentals = matchIds.length
    ? await rentalQuery.in('match_id', matchIds).order('created_at', { ascending: false }).limit(5)
    : { data: [], error: null };
  if (rentals.error) return { cents: null, source: null, conflict: true };

  const rentalValues = (rentals.data ?? [])
    .map((row) => row.owner_total_cents ?? row.rental_amount_cents)
    .filter((value): value is number => value != null && Number.isSafeInteger(Number(value)))
    .map(Number);
  const matchValues = (matches ?? [])
    .map((row) => row.owner_total_cents)
    .filter((value): value is number => value != null && Number.isSafeInteger(Number(value)))
    .map(Number);

  const candidates = [...rentalValues.map((cents) => ({ cents, source: 'rentals.locked_owner_total' })),
    ...matchValues.map((cents) => ({ cents, source: 'booking_matches.owner_total_cents' }))];
  if (!candidates.length) return { cents: null, source: null, conflict: false };
  if (candidates.some((item) => item.cents !== candidates[0].cents)) return { cents: null, source: null, conflict: true };
  return { ...candidates[0], conflict: false };
}

/** Completed-booking gate used before an admin approval can become payable. */
export async function affiliateBookingHasCompletedStay(client: SupabaseClient, bookingRequestId: string) {
  const { data: booking, error: bookingError } = await client.from('booking_requests')
    .select('payment_status')
    .eq('id', bookingRequestId)
    .maybeSingle();
  if (bookingError || booking?.payment_status !== 'paid') return false;

  const [{ data: stays, error: stayError }, { data: matches, error: matchError }] = await Promise.all([
    client.from('ready_stays').select('rental_id').eq('booking_request_id', bookingRequestId),
    client.from('booking_matches').select('id').eq('booking_id', bookingRequestId),
  ]);
  if (stayError || matchError) return false;
  const { data: soldStays, error: soldStayError } = await client.from('ready_stays')
    .select('rental_id').eq('sold_booking_request_id', bookingRequestId);
  if (soldStayError) return false;
  const rentalIds = [...(stays ?? []), ...(soldStays ?? [])].map((row) => row.rental_id).filter((id): id is string => typeof id === 'string');
  const matchIds = (matches ?? []).map((row) => row.id).filter((id): id is string => typeof id === 'string');
  const rentalQuery = client.from('rentals').select('id, status');
  const [readyRentals, matchedRentals] = await Promise.all([
    rentalIds.length ? rentalQuery.in('id', rentalIds) : Promise.resolve({ data: [], error: null }),
    matchIds.length
      ? client.from('rentals').select('id, status').in('match_id', matchIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (readyRentals.error || matchedRentals.error) return false;
  const rentals = [...(readyRentals.data ?? []), ...(matchedRentals.data ?? [])];
  if (rentals.some((rental) => normalizeStatus(rental.status) === 'checked_out')) return true;
  const completedCandidateIds = rentals.map((rental) => rental.id).filter((id): id is string => typeof id === 'string');
  if (!completedCandidateIds.length) return false;
  const { data: checkOutMilestones, error: milestoneError } = await client.from('rental_milestones')
    .select('id')
    .in('rental_id', completedCandidateIds)
    .eq('code', 'check_out')
    .eq('status', 'completed')
    .limit(1);
  return !milestoneError && Boolean(checkOutMilestones?.length);
}

function hasCanonicalAttribution(booking: BookingRow, leadAffiliateId: string | null) {
  return Boolean(
    booking.affiliate_id ||
      leadAffiliateId ||
      booking.affiliate_click_id ||
      booking.referral_code ||
      booking.visitor_session_row_id ||
      booking.visitor_session_id ||
      booking.visitor_id,
  );
}

function logConversionDecision(payload: {
  bookingRequestId: string;
  affiliateId?: string | null;
  source: string;
  eligible: boolean;
  reason: string;
  conversionId?: string | null;
}) {
  console.info('[affiliate-conversion]', {
    booking_request_id: payload.bookingRequestId,
    affiliate_id: payload.affiliateId ?? null,
    source: payload.source,
    eligible: payload.eligible,
    reason: payload.reason,
    conversion_id: payload.conversionId ?? null,
  });
}

async function getRentalForBooking({
  client,
  rentalId,
  bookingRequestId,
}: {
  client: SupabaseClient;
  rentalId?: string | null;
  bookingRequestId: string;
}) {
  const select = 'id, dvc_confirmation_number, status, match_id';

  if (rentalId) {
    const { data } = await client.from('rentals').select(select).eq('id', rentalId).maybeSingle();
    if (data) return data as Record<string, unknown>;
  }

  const { data: matches } = await client
    .from('booking_matches')
    .select('id')
    .eq('booking_id', bookingRequestId)
    .order('created_at', { ascending: false })
    .limit(5);

  const matchIds = (matches ?? [])
    .map((match) => (typeof match.id === 'string' ? match.id : null))
    .filter((id): id is string => Boolean(id));

  if (matchIds.length === 0) {
    return null;
  }

  const byMatch = await client
    .from('rentals')
    .select(select)
    .in('match_id', matchIds)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  return (byMatch.data as Record<string, unknown> | null) ?? null;
}

async function standardConfirmationIsComplete({
  client,
  booking,
  rentalId,
}: {
  client: SupabaseClient;
  booking: BookingRow;
  rentalId?: string | null;
}) {
  if (hasText(booking.disney_confirmation_number)) {
    return { complete: true, rentalId: rentalId ?? null, event: 'confirmation_number_saved' };
  }

  const rental = await getRentalForBooking({ client, rentalId, bookingRequestId: booking.id });
  const resolvedRentalId = hasText(rental?.id) ? rental.id : rentalId ?? null;

  if (hasText(rental?.dvc_confirmation_number)) {
    return { complete: true, rentalId: resolvedRentalId, event: 'confirmation_number_saved' };
  }

  if (!resolvedRentalId) {
    return { complete: false, rentalId: null, event: null };
  }

  const { data: milestones } = await client
    .from('rental_milestones')
    .select('code, status, occurred_at')
    .eq('rental_id', resolvedRentalId)
    .in('code', ['owner_booked', 'disney_confirmation_uploaded']);

  const completed = (milestones ?? []).some((milestone) => {
    const code = typeof milestone.code === 'string' ? milestone.code : '';
    const status = typeof milestone.status === 'string' ? milestone.status : '';
    return ['owner_booked', 'disney_confirmation_uploaded'].includes(code) && status === 'completed';
  });

  return {
    complete: completed,
    rentalId: resolvedRentalId,
    event: completed ? 'rental_milestone_completed' : null,
  };
}

async function isReadyStayBooking(client: SupabaseClient, source: string, bookingRequestId: string) {
  if (source === 'ready_stay_transfer') return true;
  const { data, error } = await client.from('ready_stays')
    .select('id')
    .eq('booking_request_id', bookingRequestId)
    .limit(1);
  if (error) return null;
  if (data?.length) return true;
  const sold = await client.from('ready_stays').select('id').eq('sold_booking_request_id', bookingRequestId).limit(1);
  if (sold.error) return null;
  return Boolean(sold.data?.length);
}

async function findLegacyLead(client: SupabaseClient, bookingRequestId: string) {
  const { data } = await client
    .from('affiliate_leads')
    .select('id, affiliate_id')
    .eq('booking_request_id', bookingRequestId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  return {
    leadId: (data?.id as string | null | undefined) ?? null,
    affiliateId: (data?.affiliate_id as string | null | undefined) ?? null,
  };
}

async function getExistingConversion(client: SupabaseClient, bookingRequestId: string) {
  const { data } = await client
    .from('affiliate_conversions')
    .select(
      'id, affiliate_id, lead_id, booking_request_id, status, booking_amount_usd, commission_rate, commission_amount_usd, confirmed_at, conversion_source, rental_id, confirmed_event, eligibility_confirmed_at, booking_amount_source',
    )
    .eq('booking_request_id', bookingRequestId)
    .maybeSingle();

  return (data as ExistingConversionRow | null) ?? null;
}

async function updateExistingConversion({
  client,
  existing,
  source,
  rentalId,
  confirmedEvent,
  confirmedAt,
  leadId,
}: {
  client: SupabaseClient;
  existing: ExistingConversionRow;
  source: string;
  rentalId: string | null;
  confirmedEvent: string;
  confirmedAt: string;
  leadId: string | null;
}) {
  const update: Record<string, unknown> = {};

  if (!existing.lead_id && leadId) update.lead_id = leadId;
  if (!existing.confirmed_at) update.confirmed_at = confirmedAt;
  if (!existing.conversion_source) update.conversion_source = source;
  if (!existing.rental_id && rentalId) update.rental_id = rentalId;
  if (!existing.confirmed_event) update.confirmed_event = confirmedEvent;
  if (!existing.eligibility_confirmed_at) update.eligibility_confirmed_at = confirmedAt;

  if (Object.keys(update).length === 0) {
    return { updated: false, id: existing.id };
  }

  const { error } = await client.from('affiliate_conversions').update(update).eq('id', existing.id);
  if (error) {
    console.error('[affiliate-conversion] existing update failed', {
      booking_request_id: existing.booking_request_id,
      conversion_id: existing.id,
      code: error.code,
      message: error.message,
    });
  }

  return { updated: !error, id: existing.id };
}

export async function ensureAffiliateConversionForBooking({
  bookingRequestId,
  source,
  rentalId = null,
  confirmedAt = null,
  client,
}: EnsureAffiliateConversionInput): Promise<EnsureAffiliateConversionResult> {
  const supabase = client ?? getSupabaseAdminClient();
  if (!supabase) {
    return { created: false, eligible: false, reason: 'admin_client_unavailable' };
  }

  const nowIso = confirmedAt ?? new Date().toISOString();

  const { data: bookingData, error: bookingError } = await supabase
    .from('booking_requests')
    .select(
      [
        'id',
        'renter_id',
        'is_test_booking',
        'affiliate_id',
        'affiliate_click_id',
        'visitor_session_row_id',
        'visitor_session_id',
        'visitor_id',
        'referral_code',
        'deposit_due',
        'deposit_paid',
        'status',
        'payment_status',
        'owner_transfer_confirmed_at',
        'disney_confirmation_number',
      ].join(', '),
    )
    .eq('id', bookingRequestId)
    .maybeSingle();

  if (bookingError || !bookingData) {
    logConversionDecision({
      bookingRequestId,
      source,
      eligible: false,
      reason: bookingError ? 'booking_lookup_failed' : 'booking_not_found',
    });
    return { created: false, eligible: false, reason: bookingError ? 'booking_lookup_failed' : 'booking_not_found' };
  }
  if ((bookingData as { is_test_booking?: boolean }).is_test_booking) {
    return { created: false, eligible: false, reason: 'test_booking' };
  }

  const booking = bookingData as unknown as BookingRow;
  if (normalizeStatus(booking.status) === 'cancelled') {
    logConversionDecision({ bookingRequestId, source, eligible: false, reason: 'booking_cancelled' });
    return { created: false, eligible: false, reason: 'booking_cancelled' };
  }
  const readyStayBooking = await isReadyStayBooking(supabase, source, bookingRequestId);
  if (readyStayBooking == null) {
    logConversionDecision({ bookingRequestId, source, eligible: false, reason: 'booking_type_lookup_failed' });
    return { created: false, eligible: false, reason: 'booking_type_lookup_failed' };
  }
  const legacyLead = await findLegacyLead(supabase, bookingRequestId);
  const affiliateId = booking.affiliate_id ?? legacyLead.affiliateId ?? null;

  if (!hasCanonicalAttribution(booking, legacyLead.affiliateId)) {
    logConversionDecision({ bookingRequestId, source, eligible: false, reason: 'not_attributed' });
    return { created: false, eligible: false, reason: 'not_attributed' };
  }

  if (!affiliateId) {
    logConversionDecision({ bookingRequestId, source, eligible: false, reason: 'affiliate_missing' });
    return { created: false, eligible: false, reason: 'affiliate_missing' };
  }

  const { data: affiliateData, error: affiliateError } = await supabase
    .from('affiliates')
    .select('id, auth_user_id, status, commission_rate')
    .eq('id', affiliateId)
    .maybeSingle();

  if (affiliateError || !affiliateData) {
    logConversionDecision({
      bookingRequestId,
      affiliateId,
      source,
      eligible: false,
      reason: affiliateError ? 'affiliate_lookup_failed' : 'affiliate_not_found',
    });
    return { created: false, eligible: false, reason: affiliateError ? 'affiliate_lookup_failed' : 'affiliate_not_found' };
  }

  const affiliate = affiliateData as AffiliateRow;
  const affiliateStatus = normalizeStatus(affiliate.status);
  if (BLOCKED_AFFILIATE_STATUSES.has(affiliateStatus) || !ELIGIBLE_AFFILIATE_STATUSES.has(affiliateStatus)) {
    logConversionDecision({ bookingRequestId, affiliateId, source, eligible: false, reason: 'affiliate_ineligible' });
    return { created: false, eligible: false, reason: 'affiliate_ineligible' };
  }
  const selfReferral = Boolean(booking.renter_id && affiliate.auth_user_id && booking.renter_id === affiliate.auth_user_id);

  let resolvedRentalId = rentalId ?? null;
  let confirmedEvent = source;

  if (readyStayBooking) {
    const milestone = resolveAffiliateBookingMilestone({
      bookingType: 'ready_stay',
      paymentStatus: booking.payment_status ?? null,
      bookingStatus: booking.status ?? null,
      ownerTransferConfirmedAt: booking.owner_transfer_confirmed_at ?? null,
    });
    if (!milestone.eligible) {
      logConversionDecision({ bookingRequestId, affiliateId, source, eligible: false, reason: milestone.reason });
      return { created: false, eligible: false, reason: milestone.reason };
    }
    confirmedEvent = milestone.event;
  } else {
    const confirmation = await standardConfirmationIsComplete({
      client: supabase,
      booking,
      rentalId,
    });
    resolvedRentalId = confirmation.rentalId;
    const milestone = resolveAffiliateBookingMilestone({
      bookingType: 'matched_stay',
      confirmationComplete: confirmation.complete && Boolean(confirmation.event),
      depositDueCents: Math.round((asNumber(booking.deposit_due) ?? 0) * 100),
      depositPaidCents: Math.round((asNumber(booking.deposit_paid) ?? 0) * 100),
    });
    if (!milestone.eligible) {
      logConversionDecision({ bookingRequestId, affiliateId, source, eligible: false, reason: milestone.reason });
      return { created: false, eligible: false, reason: milestone.reason };
    }
    confirmedEvent = confirmation.event ?? milestone.event;
  }

  const commissionRate = asNumber(affiliate.commission_rate);
  const guestAmount = await getAcceptedContractGuestAmount(supabase, bookingRequestId);
  const lockedOwner = await getLockedOwnerPayoutCents(supabase, bookingRequestId, readyStayBooking);
  const calculation = calculateAffiliateServiceRevenue({
    guestAccommodationCents: guestAmount.cents,
    ownerPayoutCents: lockedOwner.cents,
    currency: guestAmount.currency,
    commissionRate,
  });
  const { data: openEvents, error: openEventError } = await supabase.from('affiliate_conversion_events')
    .select('id, review_reason')
    .eq('booking_request_id', bookingRequestId)
    .is('resolved_at', null);
  const existing = await getExistingConversion(supabase, bookingRequestId);

  if (existing) {
    if (openEventError) {
      await supabase.from('affiliate_conversions').update({ review_required: true, review_reason: 'affiliate_financial_event_lookup_failed' }).eq('id', existing.id);
      return { created: false, eligible: false, conversionId: existing.id, reason: 'review_required:affiliate_financial_event_lookup_failed' };
    }
    if (openEvents?.length) {
      if (existing.status !== 'paid' && existing.status !== 'void') {
        await supabase.from('affiliate_conversions').update({ review_required: true, review_reason: 'stripe_refund_or_dispute_requires_manual_review' }).eq('id', existing.id);
      }
      const { error: eventLinkError } = await supabase.from('affiliate_conversion_events').update({ affiliate_conversion_id: existing.id })
        .eq('booking_request_id', bookingRequestId).is('resolved_at', null);
      if (eventLinkError) return { created: false, eligible: false, conversionId: existing.id, reason: 'review_required:affiliate_financial_event_link_failed' };
      return { created: false, eligible: false, conversionId: existing.id, reason: 'review_required:stripe_refund_or_dispute_requires_manual_review' };
    }
    const updated = await updateExistingConversion({
      client: supabase,
      existing,
      source,
      rentalId: resolvedRentalId,
      confirmedEvent,
      confirmedAt: nowIso,
      leadId: legacyLead.leadId,
    });
    logConversionDecision({
      bookingRequestId,
      affiliateId,
      source,
      eligible: true,
      reason: updated.updated ? 'updated_existing' : 'existing',
      conversionId: existing.id,
    });
    return {
      created: false,
      eligible: true,
      conversionId: existing.id,
      reason: updated.updated ? 'updated_existing' : 'existing',
    };
  }

  const calculationReviewReason = calculation.eligible ? null : guestAmount.reason ?? calculation.reason;
  const reviewReason = lockedOwner.conflict
    ? 'owner_payout_records_conflict'
    : selfReferral
      ? 'self_referral_policy_requires_business_decision'
      : openEventError
        ? 'affiliate_financial_event_lookup_failed'
        : openEvents?.length
          ? 'stripe_refund_or_dispute_requires_manual_review'
      : calculationReviewReason;
  const requiresReview = Boolean(reviewReason);
  const hasReliableFinancialBasis = calculation.eligible && !lockedOwner.conflict && !openEventError && !openEvents?.length;
  const canCalculateCommission = hasReliableFinancialBasis && !selfReferral;
  const insertPayload = {
    affiliate_id: affiliateId,
    lead_id: legacyLead.leadId,
    booking_request_id: bookingRequestId,
    status: 'pending',
    booking_amount_usd: canCalculateCommission ? calculation.serviceRevenueCents / 100 : null,
    commission_rate: commissionRate ?? 0,
    commission_amount_usd: canCalculateCommission ? calculation.commissionCents / 100 : null,
    confirmed_at: nowIso,
    conversion_source: source,
    rental_id: resolvedRentalId,
    confirmed_event: confirmedEvent,
    eligibility_confirmed_at: nowIso,
    booking_amount_source: hasReliableFinancialBasis ? calculation.basis : `review:${reviewReason ?? 'unavailable'}`,
    service_revenue_cents: hasReliableFinancialBasis ? calculation.serviceRevenueCents : null,
    guest_accommodation_cents: guestAmount.cents,
    owner_payout_cents: lockedOwner.cents,
    calculation_basis: hasReliableFinancialBasis ? calculation.basis : null,
    review_required: requiresReview,
    review_reason: reviewReason,
    guest_amount_source: guestAmount.source,
    owner_payout_source: lockedOwner.source,
  };

  const { data: inserted, error: insertError } = await supabase
    .from('affiliate_conversions')
    .insert(insertPayload)
    .select('id')
    .single();

  if (insertError) {
    if (insertError.code === '23505') {
      const racedExisting = await getExistingConversion(supabase, bookingRequestId);
      if (racedExisting) {
        logConversionDecision({
          bookingRequestId,
          affiliateId,
          source,
          eligible: true,
          reason: 'existing',
          conversionId: racedExisting.id,
        });
        return { created: false, eligible: true, conversionId: racedExisting.id, reason: 'existing' };
      }
    }

    console.error('[affiliate-conversion] insert failed', {
      booking_request_id: bookingRequestId,
      affiliate_id: affiliateId,
      source,
      code: insertError.code,
      message: insertError.message,
    });
    return { created: false, eligible: false, reason: 'conversion_insert_failed' };
  }

  const conversionId = (inserted?.id as string | null | undefined) ?? '';
  if (openEvents?.length && conversionId) {
    const { error: eventLinkError } = await supabase.from('affiliate_conversion_events')
      .update({ affiliate_conversion_id: conversionId })
      .eq('booking_request_id', bookingRequestId)
      .is('resolved_at', null);
    if (eventLinkError) {
      console.error('[affiliate-conversion] financial event link failed', { booking_request_id: bookingRequestId, conversion_id: conversionId });
      return { created: true, eligible: false, conversionId, reason: 'review_required:affiliate_financial_event_link_failed' };
    }
  }
  logConversionDecision({
    bookingRequestId,
    affiliateId,
    source,
    eligible: calculation.eligible && !requiresReview,
    reason: requiresReview ? `review_required:${reviewReason}` : 'created',
    conversionId,
  });

  return {
    created: true,
    eligible: calculation.eligible && !requiresReview,
    conversionId,
    reason: requiresReview ? `review_required:${reviewReason}` : 'created',
  };
}
