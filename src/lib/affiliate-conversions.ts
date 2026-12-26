import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { calculateCommission, commissionRateForAffiliate, serviceRevenueCents } from '@/lib/affiliate-commissions';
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
      eligible: false;
      conversionId: string;
      reason: string;
    }
  | {
      created: true;
      eligible: true;
      conversionId: string;
      reason: 'created';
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
  affiliate_id?: string | null;
  affiliate_click_id?: string | null;
  visitor_session_row_id?: string | null;
  visitor_session_id?: string | null;
  visitor_id?: string | null;
  referral_code?: string | null;
  guest_total_cents_final?: number | null;
  guest_total_cents?: number | null;
  est_cash?: number | null;
  deposit_due?: number | null;
  deposit_paid?: number | null;
  status?: string | null;
  payment_status?: string | null;
  owner_transfer_confirmed_at?: string | null;
  disney_confirmation_number?: string | null;
  affiliate_commission_terms_snapshot?: Record<string, unknown> | null;
  affiliate_commission_terms_snapshotted_at?: string | null;
};

type AffiliateRow = {
  id: string;
  status: string | null;
  commission_rate: number | null;
  tier?: string | null;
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
  service_revenue_usd?: number | null;
  owner_payout_usd?: number | null;
  owner_payout_source?: string | null;
  review_required?: boolean | null;
  review_reason?: string | null;
  payout_run_id?: string | null;
  commission_method?: string | null;
  commission_terms_snapshot?: Record<string, unknown> | null;
  fixed_commission_cents?: number | null;
  commission_check_in_verified_at?: string | null;
  payout_hold_reason?: string | null;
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

function selectBookingAmount(booking: BookingRow) {
  const finalCents = asNumber(booking.guest_total_cents_final);
  if (finalCents != null && Number.isSafeInteger(finalCents) && finalCents > 0) {
    return { amount: Math.round(finalCents) / 100, source: 'guest_total_cents_final' };
  }

  // Booking creation stores its committed full accommodation total here. The
  // optional *_final snapshot is populated only when a later final adjustment
  // (such as a guest-perks price change) is applied. Deposits and estimates are
  // deliberately never used as the commission base.
  const committedCents = asNumber(booking.guest_total_cents);
  if (committedCents != null && Number.isSafeInteger(committedCents) && committedCents > 0) {
    return { amount: committedCents / 100, source: 'guest_total_cents' };
  }

  return { amount: null, source: null };
}

async function resolveLockedPayoutCents(client: SupabaseClient, bookingRequestId: string, rentalId: string | null, readyStay: boolean) {
  let resolvedId = rentalId;
  if (!resolvedId) {
    const { data, error } = await client.from('ready_stays').select('rental_id')
      .or(`booking_request_id.eq.${bookingRequestId},sold_booking_request_id.eq.${bookingRequestId}`).limit(1).maybeSingle();
    if (error) return { cents: null, source: null, reason: 'rental_link_lookup_failed' };
    resolvedId = typeof data?.rental_id === 'string' ? data.rental_id : null;
  }

  let rental: Record<string, unknown> | null = null;
  if (resolvedId) {
    const { data, error } = await client.from('rentals')
      .select('id, match_id, owner_total_cents, rental_amount_cents')
      .eq('id', resolvedId).maybeSingle();
    if (error) return { cents: null, source: null, reason: 'rental_payout_lookup_failed' };
    if (!data) return { cents: null, source: null, reason: 'linked_rental_missing' };
    rental = data as Record<string, unknown>;
  }

  let match: Record<string, unknown> | null = null;
  if (typeof rental?.match_id === 'string') {
    const { data, error } = await client.from('booking_matches')
      .select('id, booking_id, owner_total_cents').eq('id', rental.match_id).maybeSingle();
    if (error) return { cents: null, source: null, reason: 'booking_match_payout_lookup_failed' };
    if (!data || data.booking_id !== bookingRequestId) {
      return { cents: null, source: null, reason: 'booking_match_link_conflict' };
    }
    match = data as Record<string, unknown>;
  } else {
    if (!readyStay) return { cents: null, source: null, reason: 'rental_booking_link_unverified' };
    const { data, error } = await client.from('ready_stays')
      .select('id, rental_id')
      .eq('rental_id', resolvedId)
      .or(`booking_request_id.eq.${bookingRequestId},sold_booking_request_id.eq.${bookingRequestId}`)
      .limit(2);
    if (error) return { cents: null, source: null, reason: 'ready_stay_rental_link_lookup_failed' };
    if (!Array.isArray(data) || data.length !== 1) {
      return { cents: null, source: null, reason: data?.length ? 'ready_stay_rental_link_ambiguous' : 'ready_stay_rental_link_missing' };
    }
  }

  const rentalOwner = rental ? asNumber(rental.owner_total_cents) : null;
  const rentalAmount = rental ? asNumber(rental.rental_amount_cents) : null;
  const matchOwner = match ? asNumber(match.owner_total_cents) : null;
  const candidates = [rentalOwner, rentalAmount, matchOwner].filter((value): value is number => value != null);
  if (candidates.some((value) => !Number.isSafeInteger(value) || value < 0)) {
    return { cents: null, source: null, reason: 'owner_payout_invalid' };
  }
  if (candidates.length > 1 && candidates.some((value) => value !== candidates[0])) {
    return { cents: null, source: null, reason: 'owner_payout_conflict' };
  }
  if (candidates.length === 0) return { cents: null, source: null, reason: 'owner_payout_missing' };

  return {
    cents: candidates[0],
    source: rentalOwner != null ? 'rentals.owner_total_cents'
      : rentalAmount != null ? 'rentals.rental_amount_cents' : 'booking_matches.owner_total_cents',
    reason: null,
  };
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

async function getReadyStayForBooking(client: SupabaseClient, bookingRequestId: string) {
  const { data, error } = await client.from('ready_stays')
    .select('id, rental_id')
    .or(`booking_request_id.eq.${bookingRequestId},sold_booking_request_id.eq.${bookingRequestId}`)
    .limit(2);
  if (error) return { stay: null, reason: 'ready_stay_lookup_failed' as const };
  if (!Array.isArray(data) || data.length === 0) return { stay: null, reason: null };
  if (data.length !== 1) return { stay: null, reason: 'ready_stay_link_ambiguous' as const };
  return { stay: data[0] as { id: string; rental_id: string | null }, reason: null };
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function readReadyStayCommissionTerms(value: unknown, affiliateId: string, readyStayId: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.affiliate_id !== affiliateId || row.ready_stay_id !== readyStayId) return null;
  if (row.kind === 'fixed_ready_stay' && row.currency === 'USD' && isUuid(row.arrangement_id) && Number.isSafeInteger(row.fixed_commission_cents) && Number(row.fixed_commission_cents) > 0 && row.payout_milestone === 'actual_check_in') {
    return { method: 'fixed_ready_stay' as const, snapshot: row, fixedCents: Number(row.fixed_commission_cents), rate: null };
  }
  if (row.kind === 'service_revenue_percentage' && row.commission_basis === 'service_revenue' && typeof row.commission_rate === 'number' && Number.isFinite(row.commission_rate) && row.commission_rate > 0 && row.commission_rate <= 1) {
    return { method: 'service_revenue_percentage' as const, snapshot: row, fixedCents: null, rate: row.commission_rate };
  }
  return { method: 'review_required' as const, snapshot: row, fixedCents: null, rate: null };
}

async function getVerifiedCommissionCheckIn(client: SupabaseClient, rentalId: string | null) {
  if (!rentalId) return null;
  const { data, error } = await client.from('rental_milestones')
    .select('status, occurred_at, meta').eq('rental_id', rentalId).eq('code', 'check_in').maybeSingle();
  if (error || data?.status !== 'completed' || !data.occurred_at || new Date(data.occurred_at).getTime() > Date.now()) return null;
  const meta = data.meta && typeof data.meta === 'object' && !Array.isArray(data.meta) ? data.meta as Record<string, unknown> : {};
  const proof = meta.affiliate_checkin_verification;
  if (!proof || typeof proof !== 'object' || Array.isArray(proof)) return null;
  const attestation = proof as Record<string, unknown>;
  if (!isUuid(attestation.verified_by) || typeof attestation.evidence_note !== 'string' || !attestation.evidence_note.trim()) return null;
  return { at: data.occurred_at as string, by: attestation.verified_by };
}

export async function getAffiliateCommissionPayoutHoldReason(client: SupabaseClient, bookingRequestId: string) {
  const { data: booking, error: bookingError } = await client.from('booking_requests')
    .select('status, payment_status').eq('id', bookingRequestId).maybeSingle();
  if (bookingError || !booking) return 'booking_status_unavailable';
  if (String(booking.status ?? '').toLowerCase() === 'cancelled') return 'booking_cancelled_review';
  if (String(booking.payment_status ?? '').toLowerCase() !== 'paid') return 'guest_payment_not_fully_paid';
  for (const table of ['payments', 'transactions'] as const) {
    const column = 'booking_request_id';
    const { data, error } = await client.from(table).select('id').eq(column, bookingRequestId).in('status', ['refunded', 'cancelled']).limit(1);
    if (error) return 'refund_history_unavailable';
    if (data?.length) return 'refund_or_cancellation_requires_manual_review';
  }
  return null;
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

function isReadyStaySource(source: string, booking: BookingRow) {
  return (
    source === 'ready_stay_transfer' ||
    source === 'stripe_full_payment' ||
    booking.status === 'paid_waiting_owner_transfer' ||
    booking.status === 'transferred'
  );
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
      'id, affiliate_id, lead_id, booking_request_id, status, booking_amount_usd, service_revenue_usd, owner_payout_usd, owner_payout_source, commission_rate, commission_amount_usd, confirmed_at, conversion_source, rental_id, confirmed_event, eligibility_confirmed_at, booking_amount_source, review_required, review_reason, payout_run_id',
    )
    .eq('booking_request_id', bookingRequestId)
    .maybeSingle();

  return (data as ExistingConversionRow | null) ?? null;
}

function isUnfinalizedReview(existing: ExistingConversionRow) {
  return existing.review_required === true && existing.status === 'pending' && !existing.payout_run_id &&
    !existing.review_reason?.startsWith('legacy_');
}

async function upsertReviewConversion({
  client, existing, bookingRequestId, affiliateId, leadId, source, rentalId, confirmedEvent,
  confirmedAt, bookingAmount, bookingAmountSource, commissionRate, reason,
}: {
  client: SupabaseClient;
  existing: ExistingConversionRow | null;
  bookingRequestId: string;
  affiliateId: string;
  leadId: string | null;
  source: string;
  rentalId: string | null;
  confirmedEvent: string;
  confirmedAt: string;
  bookingAmount: number | null;
  bookingAmountSource: string | null;
  commissionRate: number | null;
  reason: string;
}) {
  const values: Record<string, unknown> = {
    booking_amount_usd: bookingAmount,
    booking_amount_source: bookingAmountSource,
    service_revenue_usd: null,
    owner_payout_usd: null,
    owner_payout_source: null,
    commission_rate: commissionRate,
    commission_amount_usd: null,
    review_required: true,
    review_reason: reason,
    updated_at: confirmedAt,
  };
  if (existing) {
    if (!isUnfinalizedReview(existing)) {
      return { created: false, eligible: true, conversionId: existing.id, reason: 'existing' } as const;
    }
    const { error } = await client.from('affiliate_conversions').update(values).eq('id', existing.id);
    if (error) return { created: false, eligible: false, reason: 'review_update_failed' } as const;
    return { created: false, eligible: false, conversionId: existing.id, reason } as const;
  }
  const { data, error } = await client.from('affiliate_conversions').insert({
    affiliate_id: affiliateId,
    lead_id: leadId,
    booking_request_id: bookingRequestId,
    status: 'pending',
    confirmed_at: confirmedAt,
    conversion_source: source,
    rental_id: rentalId,
    confirmed_event: confirmedEvent,
    eligibility_confirmed_at: confirmedAt,
    ...values,
  }).select('id').single();
  if (error?.code === '23505') {
    const raced = await getExistingConversion(client, bookingRequestId);
    if (raced && isUnfinalizedReview(raced)) {
      const retried = await client.from('affiliate_conversions').update(values).eq('id', raced.id);
      if (!retried.error) return { created: false, eligible: false, conversionId: raced.id, reason } as const;
    }
    if (raced) return { created: false, eligible: true, conversionId: raced.id, reason: 'existing' } as const;
  }
  if (error || !data?.id) return { created: false, eligible: false, reason: 'review_insert_failed' } as const;
  return { created: true, eligible: false, conversionId: data.id as string, reason } as const;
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
        'is_test_booking',
        'affiliate_id',
        'affiliate_click_id',
        'visitor_session_row_id',
        'visitor_session_id',
        'visitor_id',
        'referral_code',
        'guest_total_cents_final',
        'guest_total_cents',
        'est_cash',
        'deposit_due',
        'deposit_paid',
        'status',
        'payment_status',
        'owner_transfer_confirmed_at',
        'disney_confirmation_number',
        'affiliate_commission_terms_snapshot',
        'affiliate_commission_terms_snapshotted_at',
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
    .select('id, status, commission_rate, tier')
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

  let resolvedRentalId = rentalId ?? null;
  let confirmedEvent = source;

  const readyStayContext = await getReadyStayForBooking(supabase, bookingRequestId);
  if (readyStayContext.reason) {
    const existing = await getExistingConversion(supabase, bookingRequestId);
    const held = await upsertReviewConversion({
      client: supabase, existing, bookingRequestId, affiliateId, leadId: legacyLead.leadId,
      source, rentalId, confirmedEvent, confirmedAt: nowIso, bookingAmount: null,
      bookingAmountSource: null, commissionRate: null, reason: readyStayContext.reason,
    });
    return held;
  }
  if (booking.affiliate_commission_terms_snapshot && !readyStayContext.stay) {
    const existing = await getExistingConversion(supabase, bookingRequestId);
    return upsertReviewConversion({
      client: supabase, existing, bookingRequestId, affiliateId, leadId: legacyLead.leadId,
      source, rentalId, confirmedEvent, confirmedAt: nowIso, bookingAmount: null,
      bookingAmountSource: null, commissionRate: null, reason: 'ready_stay_link_missing_for_commission_snapshot',
    });
  }
  const isReadyStayBooking = isReadyStaySource(source, booking) || Boolean(readyStayContext.stay);
  if (readyStayContext.stay?.rental_id) resolvedRentalId = rentalId ?? readyStayContext.stay.rental_id;
  const snapshottedTerms = isReadyStayBooking && readyStayContext.stay && booking.affiliate_commission_terms_snapshot
    ? readReadyStayCommissionTerms(booking.affiliate_commission_terms_snapshot, affiliateId, readyStayContext.stay.id)
    : null;

  if (isReadyStaySource(source, booking)) {
    if (booking.payment_status !== 'paid') {
      logConversionDecision({ bookingRequestId, affiliateId, source, eligible: false, reason: 'ready_stay_not_paid' });
      return { created: false, eligible: false, reason: 'ready_stay_not_paid' };
    }
    if (booking.status !== 'transferred') {
      logConversionDecision({
        bookingRequestId,
        affiliateId,
        source,
        eligible: false,
        reason: 'ready_stay_not_transferred',
      });
      return { created: false, eligible: false, reason: 'ready_stay_not_transferred' };
    }
    if (!booking.owner_transfer_confirmed_at) {
      logConversionDecision({
        bookingRequestId,
        affiliateId,
        source,
        eligible: false,
        reason: 'ready_stay_transfer_not_confirmed',
      });
      return { created: false, eligible: false, reason: 'ready_stay_transfer_not_confirmed' };
    }
    confirmedEvent = 'ready_stay_owner_transfer_confirmed';
  } else {
    const confirmation = await standardConfirmationIsComplete({
      client: supabase,
      booking,
      rentalId,
    });
    resolvedRentalId = confirmation.rentalId;
    if (!confirmation.complete || !confirmation.event) {
      logConversionDecision({ bookingRequestId, affiliateId, source, eligible: false, reason: 'confirmation_incomplete' });
      return { created: false, eligible: false, reason: 'confirmation_incomplete' };
    }
    confirmedEvent = confirmation.event;

    const depositDue = asNumber(booking.deposit_due) ?? 0;
    const depositPaid = asNumber(booking.deposit_paid) ?? 0;
    if (depositDue > 0 && depositPaid < depositDue) {
      logConversionDecision({ bookingRequestId, affiliateId, source, eligible: false, reason: 'deposit_not_paid' });
      return { created: false, eligible: false, reason: 'deposit_not_paid' };
    }
  }

  const { amount: bookingAmount, source: bookingAmountSource } = selectBookingAmount(booking);
  const commissionRate = snapshottedTerms?.method === 'fixed_ready_stay'
    ? null
    : snapshottedTerms?.method === 'service_revenue_percentage'
      ? snapshottedTerms.rate
      : snapshottedTerms?.method === 'review_required'
        ? null
        : commissionRateForAffiliate(affiliate.tier, affiliate.commission_rate);
  const existing = await getExistingConversion(supabase, bookingRequestId);
  const payout = await resolveLockedPayoutCents(supabase, bookingRequestId, resolvedRentalId, isReadyStayBooking);
  const guestCents = bookingAmount == null ? null : Math.round(bookingAmount * 100);
  const spreadCents = guestCents == null || payout.cents == null ? null : serviceRevenueCents(guestCents, payout.cents);
  const reviewReasons = [
    !bookingAmount ? 'final_guest_accommodation_amount_missing' : null,
    snapshottedTerms?.method === 'review_required' ? 'ready_stay_commission_snapshot_requires_review' : null,
    booking.affiliate_commission_terms_snapshot && isReadyStayBooking && readyStayContext.stay && !snapshottedTerms ? 'ready_stay_commission_snapshot_invalid' : null,
    commissionRate == null && snapshottedTerms?.method !== 'fixed_ready_stay' ? 'affiliate_tier_or_rate_override_requires_review' : null,
    payout.reason,
    bookingAmount && payout.cents != null && spreadCents == null ? 'financial_inputs_invalid' : null,
  ].filter((reason): reason is string => Boolean(reason));
  const reviewReason = reviewReasons.length ? reviewReasons.join(';') : null;
  if (reviewReason) {
    const held = await upsertReviewConversion({
      client: supabase, existing, bookingRequestId, affiliateId, leadId: legacyLead.leadId,
      source, rentalId: resolvedRentalId, confirmedEvent, confirmedAt: nowIso,
      bookingAmount, bookingAmountSource, commissionRate, reason: reviewReason,
    });
    logConversionDecision({ bookingRequestId, affiliateId, source, eligible: false, reason: held.reason, conversionId: 'conversionId' in held ? held.conversionId : null });
    return held;
  }
  const ownerPayoutCents = payout.cents!;
  const ownerPayoutUsd = ownerPayoutCents / 100;
  const serviceRevenue = spreadCents! / 100;
  const appliedRate = commissionRate!;
  const fixedCommissionCents = snapshottedTerms?.method === 'fixed_ready_stay' ? snapshottedTerms.fixedCents : null;
  const commissionMethod = fixedCommissionCents == null ? 'service_revenue_percentage' : 'fixed_ready_stay';
  const commissionAmount = fixedCommissionCents == null ? calculateCommission(serviceRevenue, appliedRate) : fixedCommissionCents / 100;
  const checkIn = fixedCommissionCents == null ? null : await getVerifiedCommissionCheckIn(supabase, resolvedRentalId);
  const detectedPayoutHold = fixedCommissionCents == null ? null : await getAffiliateCommissionPayoutHoldReason(supabase, bookingRequestId);
  // Stripe dispute events are not currently linked to booking records in the
  // payment ledger. Fixed offers therefore start with an explicit admin
  // payment/refund/dispute verification hold; clearing it requires an audit note.
  const payoutHoldReason = fixedCommissionCents == null ? null : detectedPayoutHold ?? 'manual_financial_status_review_required';

  if (existing) {
    if (isUnfinalizedReview(existing)) {
      const update = {
        booking_amount_usd: bookingAmount,
        booking_amount_source: bookingAmountSource,
        owner_payout_usd: ownerPayoutUsd,
        owner_payout_source: payout.source,
        service_revenue_usd: serviceRevenue,
        commission_rate: appliedRate,
        commission_amount_usd: commissionAmount,
        commission_method: commissionMethod,
        fixed_commission_cents: fixedCommissionCents,
        commission_terms_snapshot: snapshottedTerms?.snapshot ?? null,
        commission_check_in_verified_at: payoutHoldReason ? null : checkIn?.at ?? null,
        commission_check_in_verified_by: payoutHoldReason ? null : checkIn?.by ?? null,
        payout_hold_reason: payoutHoldReason,
        payout_hold_set_at: payoutHoldReason ? nowIso : null,
        review_required: false,
        review_reason: null,
        updated_at: nowIso,
      };
      const { error } = await supabase.from('affiliate_conversions').update(update).eq('id', existing.id);
      if (error) return { created: false, eligible: false, reason: 'review_resolution_failed' };
      return { created: false, eligible: true, conversionId: existing.id, reason: 'updated_existing' };
    }
    logConversionDecision({
      bookingRequestId,
      affiliateId,
      source,
      eligible: true,
      reason: 'existing',
      conversionId: existing.id,
    });
    return {
      created: false,
      eligible: true,
      conversionId: existing.id,
      reason: 'existing',
    };
  }

  const insertPayload = {
    affiliate_id: affiliateId,
    lead_id: legacyLead.leadId,
    booking_request_id: bookingRequestId,
    status: 'pending',
    booking_amount_usd: bookingAmount,
    owner_payout_usd: ownerPayoutUsd,
    owner_payout_source: payout.source,
    service_revenue_usd: serviceRevenue,
    commission_rate: appliedRate,
    commission_amount_usd: commissionAmount,
    commission_method: commissionMethod,
    fixed_commission_cents: fixedCommissionCents,
    commission_terms_snapshot: snapshottedTerms?.snapshot ?? null,
    commission_check_in_verified_at: payoutHoldReason ? null : checkIn?.at ?? null,
    commission_check_in_verified_by: payoutHoldReason ? null : checkIn?.by ?? null,
    payout_hold_reason: payoutHoldReason,
    payout_hold_set_at: payoutHoldReason ? nowIso : null,
    confirmed_at: nowIso,
    conversion_source: source,
    rental_id: resolvedRentalId,
    confirmed_event: confirmedEvent,
    eligibility_confirmed_at: nowIso,
    booking_amount_source: bookingAmountSource,
    review_required: false,
    review_reason: null,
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
    eligible: true,
    reason: 'created',
    conversionId,
  });

  return { created: true, eligible: true, conversionId, reason: 'created' };
}
