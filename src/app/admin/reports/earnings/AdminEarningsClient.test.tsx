import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import AdminEarningsClient from './AdminEarningsClient';

const testReport = {
  rows: [{
    reservationRef: 'R-001', bookingId: 'booking-1', rentalId: 'rental-1', readyStayId: null, matchId: 'match-1',
    type: 'Rental' as const, resort: 'Polynesian', stayStart: '2026-12-01', stayEnd: '2026-12-03',
    status: 'booked', paymentStatus: 'Partially collected', currency: 'USD', earningTreatment: 'recorded' as const, estimateCurrency: null, detailHref: '/admin/matching/match-1',
    guestBookingCents: 78000, guestCollectedCents: 30000, recordedRefundsCents: 0,
    ownerBasePayoutCents: 59800, foundersBonusCents: 5200, ownerObligationCents: 65000,
    ownerPaymentsCents: 20000, ownerRemainingCents: 45000, recordedCashNetCents: 40000,
    processingFeesCents: null, affiliateCommissionCents: null, affiliateCommissionCurrency: 'USD' as const,
    projectedMarginCents: 13000, estimatedGuestPriceCents: null, estimatedOwnerBasePayoutCents: null,
    estimatedFoundersBonusCents: null, estimatedOwnerPayoutCents: null, estimatedMarginCents: null,
    dataQualityFlags: ['processing_fee_not_recorded'],
  }, {
    reservationRef: 'RS-6e7f9d13', bookingId: null, rentalId: 'rental-unsold', readyStayId: '6e7f9d13', matchId: null,
    type: 'Ready Stay' as const, resort: 'Saratoga', stayStart: '2027-01-18', stayEnd: '2027-01-20',
    status: 'listed · submitted', paymentStatus: 'Submitted · not sold · estimate only', currency: 'USD',
    earningTreatment: 'listing_estimate' as const, estimateCurrency: 'USD', detailHref: '/admin/ready-stays',
    guestBookingCents: null, guestCollectedCents: 0, recordedRefundsCents: 0, ownerBasePayoutCents: null,
    foundersBonusCents: null, ownerObligationCents: null, ownerPaymentsCents: 0, ownerRemainingCents: null,
    recordedCashNetCents: 0, processingFeesCents: null, affiliateCommissionCents: null, affiliateCommissionCurrency: 'USD' as const,
    projectedMarginCents: null, estimatedGuestPriceCents: 78000, estimatedOwnerBasePayoutCents: 59800,
    estimatedFoundersBonusCents: 5200, estimatedOwnerPayoutCents: 65000, estimatedMarginCents: 13000,
    dataQualityFlags: ['unsold_ready_stay_listing_estimate_not_realized', 'processing_fee_not_recorded'],
  }],
  reservationTotals: Object.fromEntries(['guestBookingCents','guestCollectedCents','recordedRefundsCents','ownerBasePayoutCents','foundersBonusCents','ownerObligationCents','ownerPaymentsCents','ownerRemainingCents','recordedCashNetCents','processingFeesCents','affiliateCommissionCents','projectedMarginCents'].map((key) => [key, [{ currency: 'USD', amountCents: key === 'processingFeesCents' ? null : 100, includedRecords: key === 'processingFeesCents' ? 0 : 1, excludedRecords: key === 'processingFeesCents' || key === 'affiliateCommissionCents' ? 1 : 0 }]])),
  reservationExcludedCount: 0,
  events: [{ eventId: 'event-1', reservationRef: 'R-001', bookingId: 'booking-1', matchId: 'match-1', transactionDate: '2026-12-01T12:00:00Z', paidAt: '2026-12-01T12:00:00Z', createdAt: '2026-12-01T12:00:00Z', direction: 'in', type: 'deposit', status: 'succeeded', currency: 'USD', amountCents: 30000, cashMovementCents: 30000, platformSplitCents: null, ownerSplitCents: null, taxSplitCents: null, dataQualityFlags: [] }],
  undatedEvents: [{ eventId: 'event-2', reservationRef: 'R-001', bookingId: 'booking-1', matchId: 'match-1', transactionDate: null, paidAt: null, createdAt: '2026-12-01T13:00:00Z', direction: 'in', type: 'booking', status: 'succeeded', currency: 'USD', amountCents: 5000, cashMovementCents: 5000, platformSplitCents: null, ownerSplitCents: null, taxSplitCents: null, dataQualityFlags: ['payment_date_unavailable'] }],
  eventTotals: [{ currency: 'USD', amountCents: 30000, includedRecords: 1, excludedRecords: 0 }],
  eventExcludedCount: 0, undatedEventCount: 1, availableCurrencies: ['USD'], statusOptions: ['booked','Partially collected'],
  dateBasis: { reservations: 'Stay check-in date', transactions: 'Transaction paid_at only', timezone: 'UTC' as const },
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('admin earnings report presentation', () => {
  it('shows compact mobile reservation details, clear projection labels, and both export choices', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, report: testReport }) })));
    const { container } = render(<AdminEarningsClient />);
    expect((await screen.findAllByText('R-001')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Projected reservation margin.*before fees, commissions, taxes, and refunds/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Recorded net cash movement (all time)').length).toBeGreaterThan(0);
    expect(screen.getByText('Download reservation CSV')).toBeTruthy();
    expect(screen.getByText('Download transaction CSV')).toBeTruthy();
    expect(screen.getAllByText('Download undated CSV').length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: /submitted listing estimate · not sold or realized · USD/i })).toBeTruthy();
    for (const estimate of ['$780.00', '$598.00', '$52.00', '$650.00', '$130.00']) {
      expect(screen.getAllByText(estimate).length).toBeGreaterThan(0);
    }
    expect(screen.getByText(/Known subtotal:/)).toBeTruthy();
    const feeSummary = screen.getAllByText('Recorded processing fees')[0].parentElement?.parentElement;
    expect(feeSummary?.textContent).toMatch(/Unavailable.*0 known · 1 unavailable/);
    expect(screen.getAllByText('Data quality (2)')).toHaveLength(2);
    const reservationTableRegion = screen.getByRole('region', { name: /scroll horizontally for all columns/i });
    expect(reservationTableRegion.className).toContain('overflow-x-auto');
    expect(reservationTableRegion.querySelectorAll('thead th')).toHaveLength(17);
    expect(screen.getByRole('heading', { name: 'Earnings report' }).className).toContain('!text-white');
    expect(screen.getByRole('heading', { name: /submitted listing estimate/i }).className).toContain('!text-[#f0cf77]');
    const cardList = container.querySelector('[class*="md:hidden"]');
    expect(cardList).toBeTruthy();
    expect(screen.getAllByText(/processing fee not recorded/i).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getByText(/transaction cash-period totals use verified paid_at timestamps only/i)).toBeTruthy());
    expect(screen.getByText(/undated transaction records/i)).toBeTruthy();
  });

  it('never formats a known amount as money when its currency is unknown', async () => {
    const unknownCurrencyReport = {
      ...testReport,
      rows: [{ ...testReport.rows[0], currency: 'UNKNOWN' }],
      reservationTotals: {
        ...testReport.reservationTotals,
        guestBookingCents: [{ currency: 'Currency unavailable', amountCents: null, includedRecords: 0, excludedRecords: 1 }],
      },
      availableCurrencies: ['UNKNOWN'],
    };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, report: unknownCurrencyReport }) })));
    const { container } = render(<AdminEarningsClient />);
    await screen.findAllByText('Currency unavailable');
    expect(container.textContent).not.toContain('UNKNOWN $780.00');
    expect(container.textContent).toContain('Currency unavailable');
  });
});
