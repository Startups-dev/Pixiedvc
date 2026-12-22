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
  guest_total_cents_final?: number | null;
  guest_total_cents?: number | null;
  deposit_currency?: string | null;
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

function selectGuestAccommodationAmount(booking: BookingRow) {
  const finalCents = asNumber(booking.guest_total_cents_final);
  if (finalCents != null && Number.isSafeInteger(finalCents) && finalCents >= 0) {
    return { cents: finalCents, source: 'guest_total_cents_final' };
  }

  const guestCents = asNumber(booking.guest_total_cents);
  if (guestCents != null && Number.isSafeInteger(guestCents) && guestCents >= 0) {
    return { cents: guestCents, source: 'guest_total_cents' };
  }

  return { cents: null, source: null };
}

async function getLockedOwnerPayoutCents(client: SupabaseClient, bookingRequestId: string, readyStay: boolean) {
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

  if (readyStay) {
    const { data: stays, error } = await client.from('ready_stays')
      .select('owner_total_cents').eq('booking_request_id', bookingRequestId).limit(2);
    if (error) return { cents: null, source: null, conflict: true };
    const readyValues = (stays ?? []).map((row) => row.owner_total_cents)
      .filter((value): value is number => value != null && Number.isSafeInteger(Number(value))).map(Number);
    if (readyValues.length > 1 || readyValues.some((value) => value !== readyValues[0])) return { cents: null, source: null, conflict: true };
    if (readyValues.length === 1) return { cents: readyValues[0], source: 'ready_stays.owner_total_cents', conflict: false };
  }

  const candidates = [...rentalValues.map((cents) => ({ cents, source: 'rentals.locked_owner_total' })),
    ...matchValues.map((cents) => ({ cents, source: 'booking_matches.owner_total_cents' }))];
  if (!candidates.length) return { cents: null, source: null, conflict: false };
  if (candidates.some((item) => item.cents !== candidates[0].cents)) return { cents: null, source: null, conflict: true };
  return { ...candidates[0], conflict: false };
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
        'guest_total_cents_final',
        'guest_total_cents',
        'deposit_currency',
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
  const guestAmount = selectGuestAccommodationAmount(booking);
  const lockedOwner = await getLockedOwnerPayoutCents(supabase, bookingRequestId, readyStayBooking);
  const calculation = calculateAffiliateServiceRevenue({
    guestAccommodationCents: guestAmount.cents,
    ownerPayoutCents: lockedOwner.cents,
    currency: booking.deposit_currency,
    commissionRate,
  });
  const existing = await getExistingConversion(supabase, bookingRequestId);

  if (existing) {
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

  const reviewReason = lockedOwner.conflict
    ? 'owner_payout_records_conflict'
    : selfReferral
      ? 'self_referral_policy_requires_business_decision'
      : calculation.eligible ? null : calculation.reason;
  const requiresReview = Boolean(reviewReason);
  const insertPayload = {
    affiliate_id: affiliateId,
    lead_id: legacyLead.leadId,
    booking_request_id: bookingRequestId,
    status: 'pending',
    booking_amount_usd: calculation.eligible && !selfReferral ? calculation.serviceRevenueCents / 100 : null,
    commission_rate: commissionRate ?? 0,
    commission_amount_usd: calculation.eligible && !selfReferral ? calculation.commissionCents / 100 : null,
    confirmed_at: nowIso,
    conversion_source: source,
    rental_id: resolvedRentalId,
    confirmed_event: confirmedEvent,
    eligibility_confirmed_at: nowIso,
    booking_amount_source: calculation.eligible ? calculation.basis : `review:${calculation.reason}`,
    service_revenue_cents: calculation.eligible ? calculation.serviceRevenueCents : null,
    guest_accommodation_cents: guestAmount.cents,
    owner_payout_cents: lockedOwner.cents,
    calculation_basis: calculation.eligible ? calculation.basis : null,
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
