import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { EarningsReservation } from './earnings';
import { getAdminEarningsReport } from './earnings';
import { buildReservationEarningsCsv, buildTransactionEarningsCsv } from './earnings-csv';

type Fixture = Record<string, Record<string, unknown>[]>;
class FakeQuery {
  static selections: Array<{ table: string; columns: string }> = [];
  private filters: Array<{ key: string; values: unknown[] }> = [];
  private start = 0;
  private end = 999;
  constructor(private table: string, private fixture: Fixture) {}
  select(columns: string) { FakeQuery.selections.push({ table: this.table, columns }); return this; }
  order() { return this; }
  range(start: number, end: number) { this.start = start; this.end = end; return this; }
  in(key: string, values: unknown[]) { this.filters.push({ key, values }); return this; }
  then(resolve: (value: { data: Record<string, unknown>[]; error: null }) => unknown, reject?: (reason: unknown) => unknown) {
    const filtered = (this.fixture[this.table] ?? []).filter((row) => this.filters.every((filter) => filter.values.includes(row[filter.key])));
    return Promise.resolve({ data: filtered.slice(this.start, this.end + 1), error: null }).then(resolve, reject);
  }
}

const fixtures: Fixture = {
  rentals: [
    { id: 'r-ready', match_id: null, owner_user_id: 'owner-1', resort_id: 'resort-1', resort_code: 'POLY', check_in: '2026-12-01', check_out: '2026-12-06', points_required: 26, status: 'completed', rental_amount_cents: 65000, guest_total_cents: 78000, owner_base_rate_per_point_cents: 2300, owner_premium_per_point_cents: 0, owner_founding_bonus_per_point_cents: 200, owner_total_cents: 65000, owner_rate_per_point_cents: 2500 },
    { id: 'r-regular', match_id: 'm-regular', owner_user_id: 'owner-2', resort_id: 'resort-1', resort_code: 'POLY', check_in: '2026-12-01', check_out: '2026-12-04', points_required: 20, status: 'booked', rental_amount_cents: 40000, guest_total_cents: 50000, owner_base_rate_per_point_cents: 2000, owner_premium_per_point_cents: 0, owner_founding_bonus_per_point_cents: 0, owner_total_cents: 40000, owner_rate_per_point_cents: 2000 },
    { id: 'r-cancelled', match_id: 'm-cancelled', owner_user_id: 'owner-3', resort_id: 'resort-1', resort_code: 'POLY', check_in: '2026-12-02', check_out: '2026-12-03', points_required: null, status: 'cancelled', rental_amount_cents: null, guest_total_cents: null, owner_base_rate_per_point_cents: null, owner_premium_per_point_cents: null, owner_founding_bonus_per_point_cents: null, owner_total_cents: null, owner_rate_per_point_cents: null },
    { id: 'r-cad', match_id: 'm-cad', owner_user_id: 'owner-4', resort_id: 'resort-2', resort_code: 'VGC', check_in: '2026-12-01', check_out: '2026-12-02', points_required: 10, status: 'needs_dvc_booking', rental_amount_cents: 18000, guest_total_cents: 25000, owner_base_rate_per_point_cents: 1800, owner_premium_per_point_cents: 0, owner_founding_bonus_per_point_cents: 0, owner_total_cents: 18000, owner_rate_per_point_cents: 1800 },
    { id: 'r-unsold', match_id: null, owner_user_id: 'owner-5', resort_id: 'resort-3', resort_code: 'Saratoga', check_in: '2027-01-18', check_out: '2027-01-20', points_required: 26, status: 'listed', rental_amount_cents: null, owner_base_rate_per_point_cents: null, owner_premium_per_point_cents: null, owner_founding_bonus_per_point_cents: null, owner_total_cents: null, owner_rate_per_point_cents: null },
  ],
  ready_stays: [
    { id: 'rs-1', owner_id: 'owner-1', rental_id: 'r-ready', resort_id: 'resort-1', check_in: '2026-12-01', check_out: '2026-12-06', points: 26, status: 'sold', verification_status: 'approved', verification_submitted_at: '2026-10-01', created_at: '2026-09-01', booking_request_id: 'b-ready', sold_booking_request_id: 'b-ready', founding_bonus_per_point_cents: 200, owner_price_per_point_cents: 2300, guest_price_per_point_cents: 3000, is_test_listing: false, updated_at: '2026-10-01' },
    { id: 'rs-unsold', owner_id: 'owner-5', rental_id: 'r-unsold', resort_id: 'resort-3', check_in: '2027-01-18', check_out: '2027-01-20', points: 26, status: 'listed', verification_status: 'submitted', verification_submitted_at: '2026-11-01', created_at: '2026-10-01', booking_request_id: null, sold_booking_request_id: null, founding_bonus_per_point_cents: null, owner_price_per_point_cents: 2300, guest_price_per_point_cents: 3000, is_test_listing: false, updated_at: '2026-11-01' },
  ],
  booking_matches: [
    { id: 'm-regular', booking_id: 'b-regular', owner_total_cents: 40000, owner_base_rate_per_point_cents: 2000, owner_founding_bonus_per_point_cents: 0, owner_rate_per_point_cents: 2000 },
    { id: 'm-cancelled', booking_id: 'b-cancelled', owner_total_cents: null, owner_base_rate_per_point_cents: null, owner_founding_bonus_per_point_cents: null, owner_rate_per_point_cents: null },
    { id: 'm-cad', booking_id: 'b-cad', owner_total_cents: 18000, owner_base_rate_per_point_cents: 1800, owner_founding_bonus_per_point_cents: 0, owner_rate_per_point_cents: 1800 },
  ],
  booking_requests: [
    { id: 'b-ready', status: 'confirmed', check_in: '2026-12-01', check_out: '2026-12-06', guest_total_cents: 78000, guest_total_cents_final: null, est_cash: null, deposit_currency: 'USD', primary_resort_id: 'resort-1', booking_request_number: 'R-001' },
    { id: 'b-regular', status: 'confirmed', check_in: '2026-12-01', check_out: '2026-12-04', guest_total_cents: 50000, guest_total_cents_final: null, est_cash: null, deposit_currency: 'USD', primary_resort_id: 'resort-1', booking_request_number: 'R-002' },
    { id: 'b-cancelled', status: 'cancelled', check_in: '2026-12-02', check_out: '2026-12-03', guest_total_cents: null, guest_total_cents_final: null, est_cash: 950, deposit_currency: 'USD', primary_resort_id: 'resort-1', booking_request_number: 'R-003' },
    { id: 'b-cad', status: 'submitted', check_in: '2026-12-01', check_out: '2026-12-02', guest_total_cents: 25000, guest_total_cents_final: null, est_cash: null, deposit_currency: 'CAD', primary_resort_id: 'resort-2', booking_request_number: 'R-004' },
  ],
  resorts: [{ id: 'resort-1', name: 'Polynesian', slug: 'polynesian' }, { id: 'resort-2', name: 'VGC', slug: 'vgc' }, { id: 'resort-3', name: 'Saratoga', slug: 'saratoga' }],
  owners: [{ id: 'owner-5', user_id: 'owner-5', founding_owner_bonus_cents_per_point: 200, founding_owner_bonus_started_at: '2026-10-15T12:00:00.000Z', founding_owner_bonus_expires_at: '2026-11-15T12:00:00.000Z' }],
  affiliate_conversions: [
    { id: 'commission-1', booking_request_id: 'b-ready', status: 'paid', commission_amount_usd: '12.34' },
    { id: 'commission-void', booking_request_id: 'b-regular', status: 'void', commission_amount_usd: '8.00' },
  ],
  transactions: [
    { id: 'e-deposit', match_id: null, booking_request_id: 'b-ready', direction: 'in', txn_type: 'deposit', amount_cents: 30000, currency: 'USD', status: 'succeeded', paid_at: '2026-12-01T14:00:00Z', created_at: '2026-12-01T14:00:00Z', meta: null },
    { id: 'e-balance', match_id: null, booking_request_id: 'b-ready', direction: 'in', txn_type: 'booking', amount_cents: 48000, currency: 'USD', status: 'succeeded', paid_at: '2026-12-02T12:00:00Z', created_at: '2026-12-02T12:00:00Z', meta: null },
    { id: 'e-owner-payout', match_id: null, booking_request_id: 'b-ready', direction: 'out', txn_type: 'owner_payout', amount_cents: 20000, currency: 'USD', status: 'succeeded', paid_at: '2026-12-02T14:00:00Z', created_at: '2026-12-02T14:00:00Z', meta: null },
    { id: 'e-owner-reversal', match_id: null, booking_request_id: 'b-ready', direction: 'in', txn_type: 'owner_payout', amount_cents: 3000, currency: 'USD', status: 'succeeded', paid_at: '2026-12-03T14:00:00Z', created_at: '2026-12-03T14:00:00Z', meta: null },
    { id: 'e-deposit-regular', match_id: 'm-regular', booking_request_id: 'b-regular', direction: 'in', txn_type: 'deposit', amount_cents: 5000, currency: 'USD', status: 'succeeded', paid_at: '2026-12-02T09:00:00Z', created_at: '2026-12-02T09:00:00Z', meta: null },
    { id: 'e-refund-regular', match_id: 'm-regular', booking_request_id: 'b-regular', direction: 'out', txn_type: 'booking', amount_cents: 2000, currency: 'USD', status: 'succeeded', paid_at: '2026-12-02T10:00:00Z', created_at: '2026-12-02T10:00:00Z', meta: null },
    { id: 'e-refunded-unknown', match_id: 'm-cancelled', booking_request_id: 'b-cancelled', direction: 'in', txn_type: 'deposit', amount_cents: 10000, currency: 'USD', status: 'refunded', paid_at: '2026-12-02T11:00:00Z', created_at: '2026-12-02T11:00:00Z', meta: null },
    { id: 'e-pending', match_id: null, booking_request_id: 'b-ready', direction: 'in', txn_type: 'booking', amount_cents: 9000, currency: 'USD', status: 'pending', paid_at: '2026-12-02T23:59:59Z', created_at: '2026-12-02T23:59:59Z', meta: null },
    { id: 'e-failed', match_id: null, booking_request_id: 'b-ready', direction: 'in', txn_type: 'booking', amount_cents: 10000, currency: 'USD', status: 'failed', paid_at: '2026-12-02T23:59:59Z', created_at: '2026-12-02T23:59:59Z', meta: null },
    { id: 'e-cad', match_id: 'm-cad', booking_request_id: 'b-cad', direction: 'in', txn_type: 'deposit', amount_cents: 10000, currency: 'CAD', status: 'succeeded', paid_at: '2026-12-02T23:59:59Z', created_at: '2026-12-01T23:59:59Z', meta: null },
    { id: 'e-cad-undated', match_id: 'm-cad', booking_request_id: 'b-cad', direction: 'in', txn_type: 'booking', amount_cents: 5000, currency: 'CAD', status: 'succeeded', paid_at: null, created_at: '2026-12-02T12:00:00Z', meta: null },
    { id: 'e-cad-outside', match_id: 'm-cad', booking_request_id: 'b-cad', direction: 'in', txn_type: 'booking', amount_cents: 15000, currency: 'CAD', status: 'succeeded', paid_at: '2026-12-03T00:00:00Z', created_at: '2026-12-02T23:59:59Z', meta: null },
  ],
  transaction_splits: [
    { id: 'split-owner', transaction_id: 'e-owner-payout', recipient_type: 'owner', amount_cents: 20000 },
    { id: 'split-tax', transaction_id: 'e-balance', recipient_type: 'tax_authority', amount_cents: 3000 },
  ],
};

function fakeClient(fixture: Fixture = fixtures) {
  return { from: (table: string) => new FakeQuery(table, fixture) } as unknown as SupabaseClient;
}
const filters = { start: '2026-12-01', end: '2026-12-02', currency: 'all', status: 'all' };
const findRow = (report: Awaited<ReturnType<typeof getAdminEarningsReport>>, ref: string) => report.rows.find((row) => row.reservationRef === ref)!;

describe('admin earnings report', () => {
  it('selects only columns present in the production rentals, matches, and booking request schemas', async () => {
    FakeQuery.selections = [];
    const report = await getAdminEarningsReport(fakeClient(), filters);

    expect(report.rows).toHaveLength(4);
    expect(FakeQuery.selections.find((query) => query.table === 'rentals')?.columns).not.toContain('guest_total_cents');
    expect(FakeQuery.selections.find((query) => query.table === 'booking_matches')?.columns).not.toContain('owner_founding_bonus_per_point_cents');
    expect(FakeQuery.selections.find((query) => query.table === 'booking_requests')?.columns).not.toContain('booking_request_number');
    expect(findRow(report, 'BK-b-ready').guestBookingCents).toBe(78000);
    expect(findRow(report, 'BK-b-ready').foundersBonusCents).toBe(5200);
  });

  it('keeps submitted unsold Ready Stay values as a separate, non-realized USD estimate', async () => {
    const report = await getAdminEarningsReport(fakeClient(), { ...filters, start: '2027-01-18', end: '2027-01-20' });
    const row = findRow(report, 'RS-rs-unsol');
    expect(row).toMatchObject({
      resort: 'Saratoga', stayStart: '2027-01-18', stayEnd: '2027-01-20', earningTreatment: 'listing_estimate',
      currency: 'UNKNOWN', estimateCurrency: 'USD', guestBookingCents: null, ownerBasePayoutCents: null, foundersBonusCents: null,
      ownerObligationCents: null, projectedMarginCents: null,
      estimatedGuestPriceCents: 78000, estimatedOwnerBasePayoutCents: 59800,
      estimatedFoundersBonusCents: 5200, estimatedOwnerPayoutCents: 65000, estimatedMarginCents: 13000,
    });
    expect(row.dataQualityFlags).toContain('unsold_ready_stay_listing_estimate_not_realized');
    expect(row.dataQualityFlags).toContain('founders_bonus_estimate_resolved_at_submission_time');
    expect(report.reservationTotals.ownerBasePayoutCents).toEqual([{ currency: 'Currency unavailable', amountCents: null, includedRecords: 0, excludedRecords: 1 }]);
    const csv = buildReservationEarningsCsv([row]);
    expect(csv).toContain('"listing_estimate"');
    expect(csv).toContain('"Unavailable"');
    expect(csv).toContain('"78000"');
    expect(csv).toContain('"65000"');
  });

  it('keeps the legacy Founders estimate unavailable when the owner record is missing', async () => {
    const report = await getAdminEarningsReport(fakeClient({ ...fixtures, owners: [] }), { ...filters, start: '2027-01-18', end: '2027-01-20' });
    const row = findRow(report, 'RS-rs-unsol');
    expect(row.estimatedGuestPriceCents).toBe(78000);
    expect(row.estimatedOwnerBasePayoutCents).toBe(59800);
    expect(row.estimatedFoundersBonusCents).toBeNull();
    expect(row.estimatedOwnerPayoutCents).toBeNull();
    expect(row.estimatedMarginCents).toBeNull();
    expect(row.dataQualityFlags).toContain('founders_bonus_owner_record_unavailable_for_legacy_estimate');
  });

  it('returns unavailable for an all-unknown metric and labels partially known totals as subtotals', async () => {
    const report = await getAdminEarningsReport(fakeClient(), { ...filters, start: '2026-12-01', end: '2026-12-02', currency: 'USD' });
    const collected = report.reservationTotals.guestCollectedCents.find((total) => total.currency === 'USD');
    expect(collected).toMatchObject({ amountCents: 83000, includedRecords: 2, excludedRecords: 1 });
    expect(report.reservationTotals.ownerBasePayoutCents.find((total) => total.currency === 'USD')).toMatchObject({ amountCents: 99800, includedRecords: 2, excludedRecords: 1 });
    const unknownCurrency = await getAdminEarningsReport(fakeClient({
      ...fixtures,
      booking_requests: [{ ...fixtures.booking_requests[1], deposit_currency: null }],
      rentals: [fixtures.rentals[1]], ready_stays: [], booking_matches: [fixtures.booking_matches[0]], transactions: [], transaction_splits: [], affiliate_conversions: [],
    }), { ...filters, start: '2026-12-01', end: '2026-12-01' });
    expect(unknownCurrency.reservationTotals.guestBookingCents).toEqual([{ currency: 'Currency unavailable', amountCents: null, includedRecords: 0, excludedRecords: 1 }]);
    const unknownCurrencyRow = findRow(unknownCurrency, 'BK-b-regula');
    expect(unknownCurrencyRow.guestBookingCents).toBe(50000);
    expect(buildReservationEarningsCsv([unknownCurrencyRow])).toContain('"Currency unavailable"');
  });

  it('uses locked Ready Stay snapshots once and matches the 26 point example', async () => {
    const report = await getAdminEarningsReport(fakeClient(), filters);
    const row = findRow(report, 'BK-b-ready');
    expect(report.rows.filter((item) => item.rentalId === 'r-ready')).toHaveLength(1);
    expect(row.type).toBe('Ready Stay');
    expect(row.ownerBasePayoutCents).toBe(59800);
    expect(row.foundersBonusCents).toBe(5200);
    expect(row.ownerObligationCents).toBe(65000);
    expect(row.projectedMarginCents).toBe(13000);
    expect(row.guestCollectedCents).toBe(78000);
    expect(row.recordedRefundsCents).toBe(0);
    expect(row.ownerPaymentsCents).toBe(17000);
    expect(row.ownerRemainingCents).toBe(48000);
    expect(row.affiliateCommissionCents).toBe(1234);
    expect(row.processingFeesCents).toBeNull();
  });

  it('shows a non-Founder as zero only when the stored bonus snapshot is zero', async () => {
    const report = await getAdminEarningsReport(fakeClient(), filters);
    const row = findRow(report, 'BK-b-regula');
    expect(row.foundersBonusCents).toBe(0);
    expect(row.guestCollectedCents).toBe(5000);
    expect(row.recordedRefundsCents).toBe(2000);
    expect(row.paymentStatus).toBe('Partially collected');
  });

  it('deduplicates linked transaction rows by stable event id and uses paid_at for period boundaries', async () => {
    const report = await getAdminEarningsReport(fakeClient(), filters);
    expect(report.events.filter((event) => event.eventId === 'e-deposit-regular')).toHaveLength(1);
    expect(report.events.some((event) => event.eventId === 'e-cad')).toBe(true);
    expect(report.events.some((event) => event.eventId === 'e-cad-outside')).toBe(false);
    expect(report.undatedEvents.map((event) => event.eventId)).toContain('e-cad-undated');
    expect(report.events.map((event) => event.eventId)).not.toContain('e-cad-undated');
    const cadReport = await getAdminEarningsReport(fakeClient(), { ...filters, currency: 'CAD', start: '2026-12-01', end: '2026-12-02' });
    expect(cadReport.events.map((event) => event.eventId)).toEqual(['e-cad']);
    expect(cadReport.undatedEvents.map((event) => event.eventId)).toEqual(['e-cad-undated']);
    expect(cadReport.undatedEvents[0].transactionDate).toBeNull();
    expect(cadReport.undatedEvents[0].dataQualityFlags).toContain('payment_date_unavailable');
    expect(findRow(cadReport, 'BK-b-cad').guestCollectedCents).toBe(30000); // Reservation history remains lifetime; dated period still excludes the out-of-range payment.
    expect(cadReport.eventTotals).toEqual([{ currency: 'CAD', amountCents: 10000, includedRecords: 1, excludedRecords: 0 }]);
    expect(findRow(cadReport, 'BK-b-cad').ownerObligationCents).toBeNull();
  });

  it('does not count booking status as payment and keeps cancellations and incomplete snapshots explicit', async () => {
    const report = await getAdminEarningsReport(fakeClient(), filters);
    const row = findRow(report, 'BK-b-cancel');
    expect(row.status).toContain('cancelled');
    expect(row.guestCollectedCents).toBeNull();
    expect(row.paymentStatus).toBe('Payment data unavailable');
    expect(row.ownerObligationCents).toBeNull();
    expect(row.foundersBonusCents).toBeNull();
    expect(row.dataQualityFlags).toContain('refunded_payment_missing_separate_refund_amount');
    expect(row.dataQualityFlags).toContain('owner_obligation_unavailable');
  });

  it('keeps period cash movements separate from projected margin and tax split', async () => {
    const report = await getAdminEarningsReport(fakeClient(), filters);
    expect(findRow(report, 'BK-b-ready').projectedMarginCents).toBe(13000);
    expect(findRow(report, 'BK-b-ready').recordedCashNetCents).toBe(61000);
    const event = report.events.find((item) => item.eventId === 'e-balance')!;
    expect(event.cashMovementCents).toBe(48000);
    expect(event.taxSplitCents).toBe(3000);
    expect(report.eventTotals.find((total) => total.currency === 'USD')?.amountCents).toBe(61000);
    expect(report.events.find((item) => item.eventId === 'e-pending')?.cashMovementCents).toBeNull();
    expect(report.events.find((item) => item.eventId === 'e-failed')?.cashMovementCents).toBeNull();
    expect(report.eventExcludedCount).toBe(3); // refunded-without-reversal, pending, and failed
  });

  it('reports totals across all filtered rows, independently of visual pagination', async () => {
    const report = await getAdminEarningsReport(fakeClient(), filters);
    const foundersTotal = report.rows.reduce((sum, row) => sum + (row.foundersBonusCents ?? 0), 0);
    const foundersSummary = report.reservationTotals.foundersBonusCents.find((item) => item.currency === 'USD')!;
    expect(foundersSummary.amountCents).toBe(foundersTotal);
    expect(foundersSummary.includedRecords).toBe(report.rows.filter((row) => row.foundersBonusCents != null).length);
    expect(report.events.map((event) => event.eventId)).toContain('e-owner-payout');
    const reservationCsv = buildReservationEarningsCsv(report.rows);
    const eventCsv = buildTransactionEarningsCsv(report.events);
    const undatedCsv = buildTransactionEarningsCsv(report.undatedEvents);
    expect(reservationCsv.split('\r\n')).toHaveLength(report.rows.length + 1);
    expect(eventCsv.split('\r\n')).toHaveLength(report.events.length + 1);
    expect(undatedCsv.split('\r\n')).toHaveLength(report.undatedEvents.length + 1);
    expect(eventCsv).not.toContain('e-cad-undated');
    expect(undatedCsv).toContain('e-cad-undated');
    expect(undatedCsv).toContain('"false"'); // Undated movements cannot enter a dated cash period.
    expect(undatedCsv).toContain('payment_date_unavailable');
    expect(undatedCsv).toContain('"Unavailable"');
  });

  it('escapes CSV delimiters and neutralizes spreadsheet formulas', () => {
    const row = findRowPlaceholder();
    row.resort = '=IMPORTXML("bad","a")';
    row.dataQualityFlags = ['-SUM(A1:A2)'];
    const csv = buildReservationEarningsCsv([row]);
    expect(csv).toContain("'=IMPORTXML");
    expect(csv).toContain('""bad""');
    expect(csv).toContain("'-SUM(A1:A2)");
    expect(csv).toContain('"');
  });
});

function findRowPlaceholder(): EarningsReservation {
  return {
    reservationRef: 'R-TEST', bookingId: 'b-test', rentalId: 'r-test', readyStayId: null, matchId: null,
    type: 'Rental' as const, resort: 'Test resort', stayStart: '2026-12-01', stayEnd: '2026-12-02',
    status: 'confirmed', paymentStatus: 'No successful payment recorded', currency: 'USD', earningTreatment: 'recorded', estimateCurrency: null, detailHref: '/admin/payouts',
    guestBookingCents: 1000, guestCollectedCents: 0, recordedRefundsCents: 0, ownerBasePayoutCents: 500,
    foundersBonusCents: 0, ownerObligationCents: 500, ownerPaymentsCents: 0, ownerRemainingCents: 500,
    recordedCashNetCents: 0, processingFeesCents: null, affiliateCommissionCents: null, affiliateCommissionCurrency: 'USD' as const,
    projectedMarginCents: 500, estimatedGuestPriceCents: null, estimatedOwnerBasePayoutCents: null,
    estimatedFoundersBonusCents: null, estimatedOwnerPayoutCents: null, estimatedMarginCents: null, dataQualityFlags: [],
  };
}
