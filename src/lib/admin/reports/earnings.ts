import type { SupabaseClient } from '@supabase/supabase-js';
import { calculateReadyStayPayoutBreakdown } from '@/lib/ready-stays/payout-calculation';
import type { FoundingOwnerBonusFields } from '@/lib/founding-owner-bonus';
import { computeReadyStayOwnerPayout } from '@/lib/ready-stays/owner-payout';

export type EarningsFilters = {
  start: string;
  end: string;
  currency: string;
  status: string;
};

type RentalRecord = {
  id: string; match_id: string | null; owner_user_id: string | null;
  resort_id: string | null; resort_code: string | null; check_in: string | null; check_out: string | null;
  points_required: number | null; status: string | null; rental_amount_cents: number | null;
  owner_base_rate_per_point_cents: number | null;
  owner_premium_per_point_cents: number | null; owner_founding_bonus_per_point_cents: number | null;
  owner_total_cents: number | null; owner_rate_per_point_cents: number | null;
};
type ReadyStayRecord = {
  id: string; owner_id: string; rental_id: string; resort_id: string; check_in: string; check_out: string;
  points: number; status: string; verification_status: string | null; booking_request_id: string | null;
  sold_booking_request_id: string | null; founding_bonus_per_point_cents: number | null;
  owner_price_per_point_cents: number; guest_price_per_point_cents: number; is_test_listing: boolean | null;
  verification_submitted_at: string | null; created_at: string | null; updated_at: string | null;
};
type OwnerBonusRecord = FoundingOwnerBonusFields & { id: string; user_id: string | null };
type BookingRecord = {
  id: string; status: string | null; check_in: string | null; check_out: string | null;
  guest_total_cents: number | null; guest_total_cents_final: number | null; est_cash: number | null;
  deposit_currency: string | null; primary_resort_id: string | null;
};
type MatchRecord = {
  id: string; booking_id: string; owner_total_cents: number | null;
  owner_base_rate_per_point_cents: number | null;
  owner_rate_per_point_cents: number | null;
};
type TransactionRecord = {
  id: string; match_id: string | null; booking_request_id: string | null; direction: string | null;
  txn_type: string | null; amount_cents: number | null; currency: string | null; status: string | null;
  paid_at: string | null; created_at: string | null; meta: Record<string, unknown> | null;
};
type SplitRecord = { id: string; transaction_id: string; recipient_type: string; amount_cents: number | null };
type CommissionRecord = { id: string; booking_request_id: string; status: string | null; commission_amount_usd: number | string | null };

export type EarningsReservation = {
  reservationRef: string;
  bookingId: string | null;
  rentalId: string | null;
  readyStayId: string | null;
  matchId: string | null;
  type: 'Rental' | 'Ready Stay';
  resort: string;
  stayStart: string | null;
  stayEnd: string | null;
  status: string;
  paymentStatus: string;
  currency: string;
  earningTreatment: 'recorded' | 'listing_estimate';
  estimateCurrency: string | null;
  detailHref: string;
  guestBookingCents: number | null;
  guestCollectedCents: number | null;
  recordedRefundsCents: number | null;
  ownerBasePayoutCents: number | null;
  foundersBonusCents: number | null;
  ownerObligationCents: number | null;
  ownerPaymentsCents: number | null;
  ownerRemainingCents: number | null;
  recordedCashNetCents: number | null;
  processingFeesCents: null;
  affiliateCommissionCents: number | null;
  affiliateCommissionCurrency: 'USD';
  projectedMarginCents: number | null;
  estimatedGuestPriceCents: number | null;
  estimatedOwnerBasePayoutCents: number | null;
  estimatedFoundersBonusCents: number | null;
  estimatedOwnerPayoutCents: number | null;
  estimatedMarginCents: number | null;
  dataQualityFlags: string[];
};

export type EarningsEvent = {
  eventId: string;
  reservationRef: string | null;
  bookingId: string | null;
  matchId: string | null;
  transactionDate: string | null;
  paidAt: string | null;
  createdAt: string | null;
  direction: string | null;
  type: string | null;
  status: string | null;
  currency: string;
  amountCents: number | null;
  cashMovementCents: number | null;
  platformSplitCents: number | null;
  ownerSplitCents: number | null;
  taxSplitCents: number | null;
  dataQualityFlags: string[];
};

export type CurrencyTotal = { currency: string; amountCents: number | null; includedRecords: number; excludedRecords: number };
export type AdminEarningsReport = {
  rows: EarningsReservation[];
  reservationTotals: Record<string, CurrencyTotal[]>;
  reservationExcludedCount: number;
  events: EarningsEvent[];
  eventTotals: CurrencyTotal[];
  eventExcludedCount: number;
  undatedEvents: EarningsEvent[];
  undatedEventCount: number;
  availableCurrencies: string[];
  statusOptions: string[];
  dateBasis: { reservations: string; transactions: string; timezone: 'UTC' };
};

const PAGE_SIZE = 1000;
const ID_CHUNK = 100;
const GUEST_TYPES = new Set(['deposit', 'booking', 'checkin']);

async function allRows<T>(makeQuery: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>) {
  const rows: T[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await makeQuery(offset, offset + PAGE_SIZE - 1);
    if (error) throw error;
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

async function rowsForIds<T>(ids: string[], query: (ids: string[], from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>) {
  const rows: T[] = [];
  for (let index = 0; index < ids.length; index += ID_CHUNK) {
    rows.push(...await allRows<T>((from, to) => query(ids.slice(index, index + ID_CHUNK), from, to)));
  }
  return rows;
}

function amountByCurrency<T>(rows: T[], getCurrency: (row: T) => string, getAmount: (row: T) => number | null) {
  const grouped = new Map<string, CurrencyTotal>();
  for (const row of rows) {
    const rawCurrency = getCurrency(row).toUpperCase();
    const currency = isCurrencyCode(rawCurrency) ? rawCurrency : 'Currency unavailable';
    const amount = getAmount(row);
    const entry = grouped.get(currency) ?? { currency, amountCents: null, includedRecords: 0, excludedRecords: 0 };
    if (currency === 'Currency unavailable' || amount == null || !Number.isSafeInteger(amount)) entry.excludedRecords += 1;
    else { entry.amountCents = (entry.amountCents ?? 0) + amount; entry.includedRecords += 1; }
    grouped.set(currency, entry);
  }
  return [...grouped.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

function isCurrencyCode(value: string) {
  if (!/^[A-Z]{3}$/.test(value)) return false;
  try {
    new Intl.NumberFormat('en-US', { style: 'currency', currency: value });
    return true;
  } catch {
    return false;
  }
}

// Ready Stay listing amounts use USD under the existing pricing/UI rule (pricingEngine + Ready Stay admin formatters).
const READY_STAY_LISTING_CURRENCY = 'USD';
const SUBMITTED_READY_STAY_STATUSES = new Set(['proof_uploaded', 'submitted', 'approved', 'rejected']);

function isSubmittedUnsoldReadyStay(stay: ReadyStayRecord) {
  return !stay.sold_booking_request_id && stay.status !== 'sold' && Boolean(
    stay.verification_submitted_at || (stay.verification_status && SUBMITTED_READY_STAY_STATUSES.has(stay.verification_status)),
  );
}

function decimalUsdToCents(value: number | string | null) {
  if (value == null || !/^-?\d+(?:\.\d{1,2})?$/.test(String(value))) return null;
  const negative = String(value).startsWith('-');
  const [whole, fraction = ''] = String(value).replace('-', '').split('.');
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(amount) ? amount * (negative ? -1 : 1) : null;
}

function dateInRange(value: string | null, start: string, end: string) {
  return Boolean(value && value >= start && value <= end);
}

function statusMatches(row: EarningsReservation, status: string) {
  return status === 'all' || row.status === status || row.paymentStatus === status;
}

export async function getAdminEarningsReport(client: SupabaseClient, filters: EarningsFilters): Promise<AdminEarningsReport> {
  const [rentals, readyStays] = await Promise.all([
    allRows<RentalRecord>((from, to) => client.from('rentals').select('id, match_id, owner_user_id, resort_id, resort_code, check_in, check_out, points_required, status, rental_amount_cents, owner_base_rate_per_point_cents, owner_premium_per_point_cents, owner_founding_bonus_per_point_cents, owner_total_cents, owner_rate_per_point_cents').order('id').range(from, to)),
    allRows<ReadyStayRecord>((from, to) => client.from('ready_stays').select('id, owner_id, rental_id, resort_id, check_in, check_out, points, status, verification_status, verification_submitted_at, created_at, booking_request_id, sold_booking_request_id, founding_bonus_per_point_cents, owner_price_per_point_cents, guest_price_per_point_cents, is_test_listing, updated_at').order('id').range(from, to)),
  ]);
  const includedReadyStays = readyStays.filter((row) => !row.is_test_listing);
  const legacyEstimateOwnerIds = [...new Set(includedReadyStays
    .filter((stay) => stay.founding_bonus_per_point_cents == null && isSubmittedUnsoldReadyStay(stay))
    .map((stay) => stay.owner_id))];
  const legacyOwnersByUser = await rowsForIds<OwnerBonusRecord>(legacyEstimateOwnerIds, (ids, from, to) => client.from('owners')
    .select('id, user_id, founding_owner_bonus_cents_per_point, founding_owner_bonus_started_at, founding_owner_bonus_expires_at')
    .in('user_id', ids).range(from, to));
  const foundOwnerUserIds = new Set(legacyOwnersByUser.map((owner) => owner.user_id).filter((id): id is string => Boolean(id)));
  const legacyEstimateOwnerIdFallbacks = legacyEstimateOwnerIds.filter((id) => !foundOwnerUserIds.has(id));
  const legacyOwnersById = await rowsForIds<OwnerBonusRecord>(legacyEstimateOwnerIdFallbacks, (ids, from, to) => client.from('owners')
    .select('id, user_id, founding_owner_bonus_cents_per_point, founding_owner_bonus_started_at, founding_owner_bonus_expires_at')
    .in('id', ids).range(from, to));
  const legacyOwnerByReadyStayOwnerId = new Map<string, OwnerBonusRecord>();
  for (const owner of [...legacyOwnersByUser, ...legacyOwnersById]) {
    if (owner.user_id) legacyOwnerByReadyStayOwnerId.set(owner.user_id, owner);
    legacyOwnerByReadyStayOwnerId.set(owner.id, owner);
  }
  const readyByRental = new Map<string, ReadyStayRecord[]>();
  for (const stay of includedReadyStays) {
    const list = readyByRental.get(stay.rental_id) ?? [];
    list.push(stay);
    readyByRental.set(stay.rental_id, list);
  }
  for (const list of readyByRental.values()) list.sort((a, b) => Number(b.status === 'sold') - Number(a.status === 'sold') || (b.updated_at ?? '').localeCompare(a.updated_at ?? ''));

  const matchIds = [...new Set(rentals.map((row) => row.match_id).filter((id): id is string => Boolean(id)))];
  const readyBookingIds = includedReadyStays.flatMap((row) => [row.sold_booking_request_id, row.booking_request_id].filter((id): id is string => Boolean(id)));
  const matches = await rowsForIds<MatchRecord>(matchIds, (ids, from, to) => client.from('booking_matches').select('id, booking_id, owner_total_cents, owner_base_rate_per_point_cents, owner_rate_per_point_cents').in('id', ids).range(from, to));
  const matchById = new Map(matches.map((row) => [row.id, row]));
  const bookingIds = [...new Set([...readyBookingIds, ...matches.map((row) => row.booking_id)])];
  const matchesByBooking = new Map<string, MatchRecord[]>();
  for (const match of matches) {
    const list = matchesByBooking.get(match.booking_id) ?? [];
    list.push(match);
    matchesByBooking.set(match.booking_id, list);
  }
  const bookings = await rowsForIds<BookingRecord>(bookingIds, (ids, from, to) => client.from('booking_requests').select('id, status, check_in, check_out, guest_total_cents, guest_total_cents_final, est_cash, deposit_currency, primary_resort_id').in('id', ids).range(from, to));
  const bookingById = new Map(bookings.map((row) => [row.id, row]));
  const resortIds = [...new Set([...rentals.map((row) => row.resort_id), ...includedReadyStays.map((row) => row.resort_id), ...bookings.map((row) => row.primary_resort_id)].filter((id): id is string => Boolean(id)))];
  const resorts = await rowsForIds<{ id: string; name: string; slug: string | null }>(resortIds, (ids, from, to) => client.from('resorts').select('id, name, slug').in('id', ids).range(from, to));
  const resortById = new Map(resorts.map((row) => [row.id, row.name]));
  const commissions = await rowsForIds<CommissionRecord>(bookingIds, (ids, from, to) => client.from('affiliate_conversions').select('id, booking_request_id, status, commission_amount_usd').in('booking_request_id', ids).range(from, to));
  const commissionsByBooking = new Map<string, CommissionRecord[]>();
  for (const commission of commissions) {
    const list = commissionsByBooking.get(commission.booking_request_id) ?? [];
    list.push(commission);
    commissionsByBooking.set(commission.booking_request_id, list);
  }

  const bookingToRowIds = new Map<string, string[]>();
  const addBookingRow = (bookingId: string | null, id: string) => {
    if (!bookingId) return;
    const list = bookingToRowIds.get(bookingId) ?? [];
    list.push(id);
    bookingToRowIds.set(bookingId, list);
  };
  const matchToRowId = new Map<string, string>();
  const candidates: Array<{ rental: RentalRecord | null; stay: ReadyStayRecord | null; id: string; bookingId: string | null; matchId: string | null }> = [];
  const rentalIdsSeen = new Set<string>();
  for (const rental of rentals) {
    const stay = readyByRental.get(rental.id)?.[0] ?? null;
    const match = rental.match_id ? matchById.get(rental.match_id) : null;
    const bookingId = stay?.sold_booking_request_id ?? stay?.booking_request_id ?? match?.booking_id ?? null;
    const id = stay ? `ready:${stay.id}` : `rental:${rental.id}`;
    candidates.push({ rental, stay, id, bookingId, matchId: rental.match_id });
    rentalIdsSeen.add(rental.id);
    if (rental.match_id) matchToRowId.set(rental.match_id, id);
    addBookingRow(bookingId, id);
  }
  for (const stay of includedReadyStays) {
    if (rentalIdsSeen.has(stay.rental_id)) continue;
    const bookingId = stay.sold_booking_request_id ?? stay.booking_request_id;
    const match = bookingId ? matchesByBooking.get(bookingId)?.[0] : null;
    const id = `ready:${stay.id}`;
    candidates.push({ rental: null, stay, id, bookingId, matchId: match?.id ?? null });
    if (match) matchToRowId.set(match.id, id);
    addBookingRow(bookingId, id);
  }

  const eventMatchIds = [...new Set(candidates.map((row) => row.matchId).filter((id): id is string => Boolean(id)))];
  const transactionsByMatch = await rowsForIds<TransactionRecord>(eventMatchIds, (ids, from, to) => client.from('transactions').select('id, match_id, booking_request_id, direction, txn_type, amount_cents, currency, status, paid_at, created_at, meta').in('match_id', ids).order('created_at').range(from, to));
  const transactionsByBooking = await rowsForIds<TransactionRecord>(bookingIds, (ids, from, to) => client.from('transactions').select('id, match_id, booking_request_id, direction, txn_type, amount_cents, currency, status, paid_at, created_at, meta').in('booking_request_id', ids).order('created_at').range(from, to));
  const txnById = new Map<string, TransactionRecord>();
  for (const txn of [...transactionsByMatch, ...transactionsByBooking]) txnById.set(txn.id, txn);
  const transactionRows = [...txnById.values()];
  const txnIds = transactionRows.map((row) => row.id);
  const splits = await rowsForIds<SplitRecord>(txnIds, (ids, from, to) => client.from('transaction_splits').select('id, transaction_id, recipient_type, amount_cents').in('transaction_id', ids).range(from, to));
  const splitsByTxn = new Map<string, SplitRecord[]>();
  for (const split of splits) {
    const list = splitsByTxn.get(split.transaction_id) ?? [];
    list.push(split);
    splitsByTxn.set(split.transaction_id, list);
  }

  const transactionsByRow = new Map<string, TransactionRecord[]>();
  const eventOwner = new Map<string, string>();
  for (const txn of transactionRows) {
    let rowId = txn.match_id ? matchToRowId.get(txn.match_id) : undefined;
    if (!rowId && txn.booking_request_id) {
      const possible = bookingToRowIds.get(txn.booking_request_id) ?? [];
      if (possible.length === 1) rowId = possible[0];
    }
    if (rowId) {
      const list = transactionsByRow.get(rowId) ?? [];
      list.push(txn);
      transactionsByRow.set(rowId, list);
      eventOwner.set(txn.id, rowId);
    }
  }

  const allRowsBuilt: EarningsReservation[] = candidates.map(({ rental, stay, id, bookingId, matchId }) => {
    const booking = bookingId ? bookingById.get(bookingId) : null;
    const linkedMatch = matchId ? matchById.get(matchId) : bookingId ? matchesByBooking.get(bookingId)?.[0] : null;
    const txns = transactionsByRow.get(id) ?? [];
    const flags = new Set<string>();
    const submittedUnsoldReadyStay = Boolean(stay && isSubmittedUnsoldReadyStay(stay));
    const earningTreatment = submittedUnsoldReadyStay ? 'listing_estimate' : 'recorded';
    if (submittedUnsoldReadyStay) flags.add('unsold_ready_stay_listing_estimate_not_realized');
    if (stay && (readyByRental.get(stay.rental_id)?.length ?? 0) > 1) flags.add('duplicate_ready_stay_link_collapsed');
    const currencies = new Set(txns.map((row) => row.currency).filter((value): value is string => Boolean(value)).map((value) => value.toUpperCase()));
    const resolvedCurrency = (booking?.deposit_currency ?? (currencies.size === 1 ? [...currencies][0] : 'UNKNOWN')).toUpperCase();
    const currency = isCurrencyCode(resolvedCurrency) ? resolvedCurrency : 'UNKNOWN';
    if (currencies.size > 1 || (currencies.size === 1 && !currencies.has(currency))) flags.add('mixed_currency_events');
    if (currency !== 'USD' && rental && rental.owner_total_cents != null) flags.add('owner_snapshot_currency_unrecorded_usd_assumption');
    const rowCurrencyConsistent = currency !== 'UNKNOWN' && currencies.size <= 1 && (!currencies.size || currencies.has(currency));
    if (currency === 'UNKNOWN') flags.add('currency_unavailable');
    const ownerCurrencyConsistent = rowCurrencyConsistent && currency === 'USD';
    if (!ownerCurrencyConsistent && (rental?.owner_total_cents != null || linkedMatch?.owner_total_cents != null || stay)) flags.add('owner_snapshot_currency_unavailable');
    const stayStart = stay?.check_in ?? booking?.check_in ?? rental?.check_in ?? null;
    const stayEnd = stay?.check_out ?? booking?.check_out ?? rental?.check_out ?? null;
    const points = stay?.points ?? rental?.points_required ?? null;
    const baseRate = rental?.owner_base_rate_per_point_cents ?? linkedMatch?.owner_base_rate_per_point_cents ?? null;
    const bonusRate = rental?.owner_founding_bonus_per_point_cents ?? stay?.founding_bonus_per_point_cents ?? null;
    let obligation = rental?.owner_total_cents ?? rental?.rental_amount_cents ?? linkedMatch?.owner_total_cents ?? null;
    const basePayout = !submittedUnsoldReadyStay && ownerCurrencyConsistent && points != null && baseRate != null ? points * baseRate : null;
    const bonus = !submittedUnsoldReadyStay && ownerCurrencyConsistent && points != null && bonusRate != null ? points * bonusRate : null;
    const legacyOwner = submittedUnsoldReadyStay && stay && stay.founding_bonus_per_point_cents == null
      ? legacyOwnerByReadyStayOwnerId.get(stay.owner_id) ?? null
      : null;
    const storedSubmissionAt = stay?.verification_submitted_at ?? stay?.created_at ?? null;
    const parsedSubmissionAt = storedSubmissionAt ? new Date(storedSubmissionAt) : null;
    const validSubmissionAt = parsedSubmissionAt && Number.isFinite(parsedSubmissionAt.getTime()) ? parsedSubmissionAt : null;
    const legacyEstimatePayout = legacyOwner && validSubmissionAt && stay && points != null
      ? computeReadyStayOwnerPayout({
        points,
        standardRateCents: stay.owner_price_per_point_cents,
        owner: legacyOwner,
        soldAt: validSubmissionAt,
      })
      : null;
    const estimateBonusRate = stay?.founding_bonus_per_point_cents ?? legacyEstimatePayout?.bonusCents ?? null;
    const estimateBreakdown = submittedUnsoldReadyStay && stay && points != null
      ? calculateReadyStayPayoutBreakdown({
        points,
        ownerBaseRatePerPointCents: stay.owner_price_per_point_cents,
        foundingBonusPerPointCents: estimateBonusRate,
        guestPricePerPointCents: stay.guest_price_per_point_cents,
      })
      : null;
    if (submittedUnsoldReadyStay && stay?.founding_bonus_per_point_cents == null && estimateBonusRate != null) {
      flags.add('founders_bonus_estimate_resolved_at_submission_time');
    }
    if (submittedUnsoldReadyStay && stay?.founding_bonus_per_point_cents == null && !legacyOwner) {
      flags.add('founders_bonus_owner_record_unavailable_for_legacy_estimate');
    }
    if (submittedUnsoldReadyStay && stay?.founding_bonus_per_point_cents == null && !validSubmissionAt) {
      flags.add('founders_bonus_submission_date_unavailable_for_legacy_estimate');
    }
    if (!ownerCurrencyConsistent) obligation = null;
    const bookingAmount = submittedUnsoldReadyStay ? null : booking?.guest_total_cents_final ?? booking?.guest_total_cents ?? null;
    const hasGuestRefunded = txns.some((row) => row.direction === 'in' && GUEST_TYPES.has(row.txn_type ?? '') && row.status === 'refunded');
    const guestPaidRows = txns.filter((row) => row.direction === 'in' && GUEST_TYPES.has(row.txn_type ?? '') && row.status === 'succeeded');
    const refundRows = txns.filter((row) => row.direction === 'out' && GUEST_TYPES.has(row.txn_type ?? '') && row.status === 'succeeded');
    const refundedOwner = txns.some((row) => row.txn_type === 'owner_payout' && row.status === 'refunded');
    if (hasGuestRefunded) flags.add('refunded_payment_missing_separate_refund_amount');
    if (refundedOwner) flags.add('owner_payout_reversal_amount_unavailable');
    if (txns.some((row) => row.txn_type === 'manual_adjustment' && row.status === 'succeeded')) flags.add('manual_adjustment_not_allocated');
    if (txns.some((row) => row.status === 'succeeded' && (!row.paid_at || !Number.isFinite(Date.parse(row.paid_at))))) flags.add('successful_transaction_payment_date_unavailable');
    if (bonusRate == null && !(submittedUnsoldReadyStay && estimateBonusRate != null)) flags.add('founders_bonus_snapshot_unavailable');
    if (!baseRate || points == null) flags.add('owner_base_snapshot_unavailable');
    if (obligation == null) flags.add('owner_obligation_unavailable');
    const guestCollected = !rowCurrencyConsistent || hasGuestRefunded ? null : guestPaidRows.reduce((sum, row) => sum + (row.amount_cents ?? 0), 0);
    const hasUnallocatedAdjustment = txns.some((row) => row.txn_type === 'manual_adjustment' && row.status === 'succeeded' && !(splitsByTxn.get(row.id) ?? []).some((split) => split.recipient_type === 'owner'));
    const hasOutboundAdjustment = txns.some((row) => row.txn_type === 'manual_adjustment' && row.direction === 'out' && row.status === 'succeeded');
    const refunds = !rowCurrencyConsistent || hasGuestRefunded || hasOutboundAdjustment ? null : refundRows.reduce((sum, row) => sum + (row.amount_cents ?? 0), 0);
    let ownerPayments: number | null = ownerCurrencyConsistent && !refundedOwner && !hasUnallocatedAdjustment ? 0 : null;
    if (ownerPayments != null) {
      for (const row of txns) {
        if (row.status !== 'succeeded') continue;
        if (row.txn_type === 'owner_payout') ownerPayments += (row.direction === 'in' ? -1 : 1) * (row.amount_cents ?? 0);
        if (row.txn_type === 'manual_adjustment') {
          const ownerSplit = (splitsByTxn.get(row.id) ?? []).filter((split) => split.recipient_type === 'owner').reduce((sum, split) => sum + (split.amount_cents ?? 0), 0);
          if (ownerSplit) ownerPayments += (row.direction === 'in' ? -1 : 1) * ownerSplit;
        }
      }
    }
    if (ownerPayments != null && obligation == null) flags.add('remaining_owner_due_unavailable');
    if (ownerPayments != null && obligation != null && ownerPayments > obligation) flags.add('owner_payments_exceed_locked_obligation');
    const remaining = obligation != null && ownerPayments != null ? Math.max(0, obligation - ownerPayments) : null;
    const commissionRows = bookingId ? commissionsByBooking.get(bookingId) ?? [] : [];
    const commissionAmounts = commissionRows.filter((row) => row.status !== 'void').map((row) => decimalUsdToCents(row.commission_amount_usd));
    const affiliateCommission = commissionRows.length && commissionAmounts.every((amount) => amount != null)
      ? commissionAmounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0)
      : null;
    if (!commissionRows.length) flags.add('affiliate_commission_not_recorded');
    if (commissionRows.length && affiliateCommission == null) flags.add('affiliate_commission_incomplete');
    flags.add('processing_fee_not_recorded');
    const projectedMargin = bookingAmount != null && obligation != null && ownerCurrencyConsistent ? bookingAmount - obligation : null;
    const recordedCashNet = rowCurrencyConsistent && !txns.some((row) => row.status === 'refunded')
      ? txns.filter((row) => row.status === 'succeeded').reduce((sum, row) => sum + (row.direction === 'in' ? 1 : row.direction === 'out' ? -1 : 0) * (row.amount_cents ?? 0), 0)
      : null;
    const guestPaymentStatus = !rowCurrencyConsistent || (guestPaidRows.length && !guestCollected)
      ? 'Payment data unavailable'
      : guestCollected == null ? 'Payment data unavailable'
        : guestCollected === 0 ? 'No successful payment recorded'
          : bookingAmount == null ? 'Collected; booking total unavailable'
            : guestCollected < bookingAmount ? 'Partially collected'
              : guestCollected === bookingAmount ? 'Collected in full' : 'Over-collected';
    if (stay && !bookingId) flags.add('ready_stay_listing_projection');
    const status = stay ? `${stay.status}${stay.verification_status ? ` · ${stay.verification_status}` : ''}` : [rental?.status, booking?.status].filter(Boolean).join(' · ') || 'Status unavailable';
    const reservationRef = bookingId ? `BK-${bookingId.slice(0, 8)}` : stay ? `RS-${stay.id.slice(0, 8)}` : `RN-${rental?.id.slice(0, 8) ?? 'unknown'}`;
    const detailHref = matchId ? `/admin/matching/${matchId}` : stay ? '/admin/ready-stays' : '/admin/payouts';
    if (currencies.size > 1) flags.add('mixed_currency_events');
    return {
      reservationRef, bookingId, rentalId: rental?.id ?? null, readyStayId: stay?.id ?? null, matchId,
      type: stay ? 'Ready Stay' : 'Rental', resort: stay ? (resortById.get(stay.resort_id) ?? 'Resort unavailable') : rental?.resort_id ? (resortById.get(rental.resort_id) ?? rental.resort_code ?? 'Resort unavailable') : rental?.resort_code ?? (booking?.primary_resort_id ? resortById.get(booking.primary_resort_id) ?? 'Resort unavailable' : 'Resort unavailable'),
      stayStart, stayEnd, status, paymentStatus: submittedUnsoldReadyStay ? 'Submitted · not sold · estimate only' : guestPaymentStatus, currency, earningTreatment, estimateCurrency: estimateBreakdown ? READY_STAY_LISTING_CURRENCY : null, detailHref,
      guestBookingCents: bookingAmount, guestCollectedCents: guestCollected, recordedRefundsCents: refunds,
      ownerBasePayoutCents: basePayout, foundersBonusCents: bonus, ownerObligationCents: obligation,
      ownerPaymentsCents: ownerPayments, ownerRemainingCents: remaining, recordedCashNetCents: recordedCashNet, processingFeesCents: null,
      affiliateCommissionCents: affiliateCommission, affiliateCommissionCurrency: 'USD', projectedMarginCents: projectedMargin,
      estimatedGuestPriceCents: estimateBreakdown?.guestTotalCents ?? null,
      estimatedOwnerBasePayoutCents: estimateBreakdown?.ownerBaseTotalCents ?? null,
      estimatedFoundersBonusCents: estimateBreakdown?.foundingBonusTotalCents ?? null,
      estimatedOwnerPayoutCents: estimateBreakdown?.ownerTotalCents ?? null,
      estimatedMarginCents: estimateBreakdown?.hannaMarginAfterBonusCents ?? null,
      dataQualityFlags: [...flags].sort(),
    };
  });

  const rowsInStayRange = allRowsBuilt.filter((row) => dateInRange(row.stayStart, filters.start, filters.end));
  const reservationExcludedCount = allRowsBuilt.length - rowsInStayRange.length + readyStays.filter((row) => row.is_test_listing).length;
  const rows = rowsInStayRange.filter((row) => (filters.currency === 'all' || row.currency === filters.currency) && statusMatches(row, filters.status));
  const rowById = new Map(candidates.map((candidate, index) => [candidate.id, allRowsBuilt[index]]));
  const filteredEvents: EarningsEvent[] = transactionRows.map((txn) => {
    const owner = eventOwner.get(txn.id);
    const reservation = owner ? rowById.get(owner) : null;
    const splitsForEvent = splitsByTxn.get(txn.id) ?? [];
    const splitSum = (type: string) => splitsForEvent.filter((split) => split.recipient_type === type).reduce((sum, split) => sum + (split.amount_cents ?? 0), 0);
    const hasSplit = (type: string) => splitsForEvent.some((split) => split.recipient_type === type);
    const flags: string[] = [];
    if (!reservation) flags.push((txn.booking_request_id && (bookingToRowIds.get(txn.booking_request_id)?.length ?? 0) > 1) ? 'ambiguous_booking_link' : 'reservation_link_unavailable');
    if (txn.status === 'refunded') flags.push('refund_amount_not_separately_recorded');
    if (!txn.currency) flags.push('currency_unavailable');
    const parsedPaidAt = txn.paid_at ? new Date(txn.paid_at) : null;
    const date = parsedPaidAt && Number.isFinite(parsedPaidAt.getTime()) ? parsedPaidAt.toISOString() : null;
    if (!date) flags.push('payment_date_unavailable');
    const amount = txn.amount_cents != null && Number.isSafeInteger(txn.amount_cents) ? txn.amount_cents : null;
    const cashMovement = txn.status === 'succeeded' && amount != null ? (txn.direction === 'out' ? -amount : txn.direction === 'in' ? amount : null) : null;
    return {
      eventId: txn.id, reservationRef: reservation?.reservationRef ?? null, bookingId: txn.booking_request_id,
      matchId: txn.match_id, transactionDate: date, paidAt: date, createdAt: txn.created_at,
      direction: txn.direction, type: txn.txn_type, status: txn.status, currency: (txn.currency ?? 'UNKNOWN').toUpperCase(),
      amountCents: amount, cashMovementCents: cashMovement,
      platformSplitCents: hasSplit('platform') ? splitSum('platform') : null,
      ownerSplitCents: hasSplit('owner') ? splitSum('owner') : null,
      taxSplitCents: hasSplit('tax_authority') ? splitSum('tax_authority') : null,
      dataQualityFlags: flags,
    };
  }).filter((event) => filters.currency === 'all' || event.currency === filters.currency)
    .filter((event) => {
      if (filters.status === 'all') return true;
      const parent = event.matchId ? matchToRowId.get(event.matchId) : event.bookingId && (bookingToRowIds.get(event.bookingId)?.length === 1) ? bookingToRowIds.get(event.bookingId)?.[0] : null;
      const reservation = parent ? rowById.get(parent) : null;
      return reservation ? statusMatches(reservation, filters.status) : false;
    });
  const events = filteredEvents.filter((event) => dateInRange(event.transactionDate?.slice(0, 10) ?? null, filters.start, filters.end));
  const undatedEvents = filteredEvents.filter((event) => event.transactionDate == null);
  const eventTotals = amountByCurrency(events, (event) => event.currency, (event) => event.cashMovementCents);
  const reservationTotals: Record<string, CurrencyTotal[]> = {};
  const moneyKeys: Array<keyof EarningsReservation> = ['guestBookingCents', 'guestCollectedCents', 'recordedRefundsCents', 'ownerBasePayoutCents', 'foundersBonusCents', 'ownerObligationCents', 'ownerPaymentsCents', 'ownerRemainingCents', 'recordedCashNetCents', 'processingFeesCents', 'projectedMarginCents'];
  for (const key of moneyKeys) reservationTotals[key] = amountByCurrency(rows, (row) => row.currency, (row) => row[key] as number | null);
  reservationTotals.affiliateCommissionCents = amountByCurrency(rows, () => 'USD', (row) => row.affiliateCommissionCents);
  const availableCurrencies = [...new Set([...allRowsBuilt.map((row) => row.currency), ...transactionRows.map((row) => (row.currency ?? 'UNKNOWN').toUpperCase())])].sort();
  const statusOptions = [...new Set(allRowsBuilt.flatMap((row) => [row.status, row.paymentStatus]))].sort();
  return {
    rows, reservationTotals, reservationExcludedCount, events, eventTotals,
    eventExcludedCount: events.filter((event) => event.cashMovementCents == null).length,
    undatedEvents, undatedEventCount: undatedEvents.length,
    availableCurrencies, statusOptions,
    dateBasis: { reservations: 'Stay check-in date', transactions: 'Transaction paid_at only; undated events excluded from dated cash totals', timezone: 'UTC' },
  };
}
