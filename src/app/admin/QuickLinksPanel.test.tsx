import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import QuickLinksPanel from './QuickLinksPanel';

describe('admin dashboard finance quick links', () => {
  it('shows website traffic analytics as a separate dashboard link from affiliate analytics', () => {
    render(<QuickLinksPanel />);

    const websiteAnalytics = screen.getByRole('link', { name: /Website Analytics View website visitors, pageviews, top pages, and referrers\. Open/i });
    const affiliateAnalytics = screen.getByRole('link', { name: /Affiliate Analytics Review affiliate traffic, conversions, and performance\. Open/i });

    expect(websiteAnalytics).toHaveAttribute('href', '/admin/analytics?tab=traffic');
    expect(affiliateAnalytics).toHaveAttribute('href', '/admin/analytics?tab=affiliates');
    expect(websiteAnalytics.className).toContain('rounded-2xl');
  });

  it('shows Earnings Report as a separate prominent destination from Finance Ledger', () => {
    render(<QuickLinksPanel />);

    const earningsReport = screen.getByRole('link', { name: /Earnings Report View reservation estimates, recorded payments, and download CSV reports\. Open/i });
    const financeLedger = screen.getByRole('link', { name: /Finance Ledger Aggregate payments, splits, and totals\. Open/i });

    expect(earningsReport).toHaveAttribute('href', '/admin/reports/earnings');
    expect(financeLedger).toHaveAttribute('href', '/admin/reports/ledger');
    expect(earningsReport.className).toContain('rounded-2xl');
    expect(financeLedger.className).toContain('rounded-2xl');
  });
});
