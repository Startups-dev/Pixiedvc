import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import AdminEarningsClient from './AdminEarningsClient';

const testReport = {
  rows: [{
    reservationRef: 'R-001', bookingId: 'booking-1', rentalId: 'rental-1', readyStayId: null, matchId: 'match-1',
    type: 'Rental' as const, resort: 'Polynesian', stayStart: '2026-12-01', stayEnd: '2026-12-03',
    status: 'booked', paymentStatus: 'Partially collected', currency: 'USD', detailHref: '/admin/matching/match-1',
    guestBookingCents: 78000, guestCollectedCents: 30000, recordedRefundsCents: 0,
    ownerBasePayoutCents: 59800, foundersBonusCents: 5200, ownerObligationCents: 65000,
    ownerPaymentsCents: 20000, ownerRemainingCents: 45000, recordedCashNetCents: 40000,
    processingFeesCents: null, affiliateCommissionCents: null, affiliateCommissionCurrency: 'USD' as const,
    projectedMarginCents: 13000, dataQualityFlags: ['processing_fee_not_recorded'],
  }],
  reservationTotals: Object.fromEntries(['guestBookingCents','guestCollectedCents','recordedRefundsCents','ownerBasePayoutCents','foundersBonusCents','ownerObligationCents','ownerPaymentsCents','ownerRemainingCents','recordedCashNetCents','processingFeesCents','affiliateCommissionCents','projectedMarginCents'].map((key) => [key, [{ currency: 'USD', amountCents: 100, includedRecords: 1, excludedRecords: 0 }]])),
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
    const cardList = container.querySelector('[class*="md:hidden"]');
    expect(cardList).toBeTruthy();
    expect(screen.getAllByText(/processing fee not recorded/i).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getByText(/transaction cash-period totals use verified paid_at timestamps only/i)).toBeTruthy());
    expect(screen.getByText(/undated transaction records/i)).toBeTruthy();
  });
});
