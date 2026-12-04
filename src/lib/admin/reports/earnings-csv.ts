import type { AdminEarningsReport, EarningsEvent, EarningsReservation } from './earnings';

function csvCell(value: string | number | boolean | null | undefined) {
  if (value == null) value = 'Unavailable';
  let text = String(value);
  if (typeof value === 'string' && /^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function line(values: Array<string | number | boolean | null | undefined>) {
  return values.map(csvCell).join(',');
}

export function buildReservationEarningsCsv(rows: EarningsReservation[]) {
  const header = ['record_type','reservation_ref','booking_id','rental_id','ready_stay_id','match_id','resort','stay_start','stay_end','reservation_status','payment_status','currency','earning_treatment','guest_booking_cents','guest_collected_cents','recorded_refunds_cents','owner_base_payout_cents','founders_bonus_cents','owner_obligation_cents','owner_payments_cents','owner_remaining_cents','recorded_cash_net_cents','processing_fees_cents','affiliate_commission_cents','affiliate_commission_currency','projected_margin_cents','estimate_currency','estimated_guest_price_cents','estimated_owner_base_payout_cents','estimated_founders_bonus_cents','estimated_owner_payout_cents','estimated_margin_cents','formula','detail_path','data_quality_flags'];
  const records = rows.map((row) => line([
    row.type, row.reservationRef, row.bookingId, row.rentalId, row.readyStayId, row.matchId, row.resort,
    row.stayStart, row.stayEnd, row.status, row.paymentStatus, row.currency === 'UNKNOWN' ? 'Currency unavailable' : row.currency, row.earningTreatment, row.guestBookingCents,
    row.guestCollectedCents, row.recordedRefundsCents, row.ownerBasePayoutCents, row.foundersBonusCents,
    row.ownerObligationCents, row.ownerPaymentsCents, row.ownerRemainingCents, row.recordedCashNetCents,
    row.processingFeesCents, row.affiliateCommissionCents, row.affiliateCommissionCurrency,
    row.projectedMarginCents, row.estimateCurrency ?? 'Unavailable', row.estimatedGuestPriceCents,
    row.estimatedOwnerBasePayoutCents, row.estimatedFoundersBonusCents, row.estimatedOwnerPayoutCents,
    row.estimatedMarginCents, row.earningTreatment === 'listing_estimate'
      ? 'Ready Stay listing estimate; guest list price minus estimated owner payout using stored listing rates and submission bonus snapshot; not realized'
      : 'projected reservation margin before fees, commissions, taxes, and refunds; guest booking amount minus total owner obligation',
    row.detailHref, row.dataQualityFlags.join('|'),
  ]));
  return [line(header), ...records].join('\r\n');
}

export function buildTransactionEarningsCsv(events: EarningsEvent[]) {
  const header = ['event_id','reservation_ref','booking_id','match_id','transaction_date_utc','paid_at','created_at','direction','event_type','status','currency','amount_cents','cash_movement_cents','dated_cash_period_included','platform_split_cents','owner_split_cents','tax_split_cents','data_quality_flags'];
  return [line(header), ...events.map((event) => line([
    event.eventId, event.reservationRef, event.bookingId, event.matchId, event.transactionDate,
    event.paidAt, event.createdAt, event.direction, event.type, event.status, event.currency === 'UNKNOWN' ? 'Currency unavailable' : event.currency,
    event.amountCents, event.cashMovementCents, Boolean(event.transactionDate && event.cashMovementCents != null), event.platformSplitCents, event.ownerSplitCents,
    event.taxSplitCents, event.dataQualityFlags.join('|'),
  ]))].join('\r\n');
}

export function getExportRows(report: AdminEarningsReport, kind: 'reservations' | 'transactions' | 'undated') {
  if (kind === 'reservations') return report.rows;
  return kind === 'undated' ? report.undatedEvents : report.events;
}
