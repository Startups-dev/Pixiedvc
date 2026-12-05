'use client';

import { useEffect, useMemo, useState } from 'react';
import type { AdminEarningsReport, EarningsEvent, EarningsReservation } from '@/lib/admin/reports/earnings';
import type { EarningsFilters } from '@/lib/admin/reports/earnings';
import { earningsFiltersQuery } from '@/lib/admin/reports/earnings-filters';

type Payload = { ok: true; report: AdminEarningsReport } | { error: string };
const PER_PAGE = 25;
const EMPTY_RESERVATIONS: EarningsReservation[] = [];
const EMPTY_EVENTS: EarningsEvent[] = [];

function isCurrencyCode(currency: string) {
  if (!/^[A-Z]{3}$/.test(currency)) return false;
  try {
    new Intl.NumberFormat('en-US', { style: 'currency', currency });
    return true;
  } catch {
    return false;
  }
}

function formatMoney(cents: number | null, currency: string) {
  if (cents == null) return 'Unavailable';
  if (!isCurrencyCode(currency)) return 'Currency unavailable';
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
  } catch {
    return 'Currency unavailable';
  }
}

function readableFlag(flag: string) {
  return flag.replaceAll('_', ' ');
}

function exportHref(kind: 'reservations' | 'transactions' | 'undated', filters: EarningsFilters) {
  return `/api/admin/reports/earnings/export?kind=${kind}&${earningsFiltersQuery(filters)}`;
}

function TotalLines({ totals }: { totals: AdminEarningsReport['reservationTotals'][string] | undefined }) {
  if (!totals?.length) return <span>Unavailable</span>;
  return <span className="space-y-1">{totals.map((total) => (
    <span className="block" key={total.currency}>
      {total.includedRecords === 0 ? 'Unavailable' : total.excludedRecords > 0 ? 'Known subtotal: ' : ''}{total.includedRecords > 0 ? formatMoney(total.amountCents, total.currency) : ''}
      <span className="ml-2 text-xs font-normal text-[#b4b4b4]">
        {total.includedRecords} known · {total.excludedRecords} unavailable
      </span>
    </span>
  ))}</span>;
}

function DataQualityDetails({ flags }: { flags: string[] }) {
  if (!flags.length) return <span>—</span>;
  return <details className="max-w-full">
    <summary className="cursor-pointer whitespace-nowrap text-amber-200">Data quality ({flags.length})</summary>
    <ul className="mt-2 space-y-1 text-amber-100">{flags.map((flag) => <li key={flag}>{readableFlag(flag)}</li>)}</ul>
  </details>;
}

function ReservationCard({ row }: { row: EarningsReservation }) {
  const line = (label: string, value: number | null, currency = row.currency) => (
    <div className="flex justify-between gap-3 border-b border-[#3a3a3a] py-1.5 last:border-0">
      <dt className="text-[#b4b4b4]">{label}</dt><dd className="text-right text-[#ececec]">{formatMoney(value, currency)}</dd>
    </div>
  );
  return <article className="rounded-2xl border border-[#3a3a3a] bg-[#2a2a2a] p-4" data-testid="earnings-reservation-card">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><a className="font-semibold text-[#ececec] underline-offset-2 hover:underline" href={row.detailHref}>{row.reservationRef}</a>
        <p className="mt-1 text-sm text-[#b4b4b4]">{row.resort} · {row.type}</p>
      </div><span className="rounded-full bg-[#212121] px-2.5 py-1 text-xs text-[#b4b4b4]">{row.status}</span>
    </div>
    <p className="mt-2 text-xs text-[#8e8ea0]">{row.stayStart ?? 'Stay date unavailable'} → {row.stayEnd ?? 'Stay date unavailable'} · {row.paymentStatus}</p>
    <dl className="mt-3 text-sm">
      {line('Guest booking amount', row.guestBookingCents)}
      {line('Actual guest payments collected', row.guestCollectedCents)}
      {line('Recorded refunds / reversals', row.recordedRefundsCents)}
      {line('Owner base payout', row.ownerBasePayoutCents)}
      {line('Founders bonus', row.foundersBonusCents)}
      {line('Total owner obligation', row.ownerObligationCents)}
      {line('Actual owner payments', row.ownerPaymentsCents)}
      {line('Remaining owner amount due', row.ownerRemainingCents)}
      {line('Recorded processing fees', row.processingFeesCents)}
      {line('Recorded affiliate commission', row.affiliateCommissionCents, row.affiliateCommissionCurrency)}
      {line('Projected reservation margin · before fees, commissions, taxes, and refunds', row.projectedMarginCents)}
      {line('Recorded net cash movement (all time)', row.recordedCashNetCents)}
    </dl>
    {row.earningTreatment === 'listing_estimate' ? <section className="mt-4 rounded-xl border border-amber-900/70 bg-[#222] p-3" aria-label="Ready Stay listing estimate">
      <h3 className="!text-[#f0cf77] text-sm font-semibold">Submitted listing estimate · not sold or realized · {row.estimateCurrency === 'USD' ? 'USD' : 'Currency unavailable'}</h3>
      <dl className="mt-2 text-sm">
        {line('Estimated guest price', row.estimatedGuestPriceCents, row.estimateCurrency ?? 'UNKNOWN')}
        {line('Estimated owner base payout', row.estimatedOwnerBasePayoutCents, row.estimateCurrency ?? 'UNKNOWN')}
        {line('Estimated Founders bonus', row.estimatedFoundersBonusCents, row.estimateCurrency ?? 'UNKNOWN')}
        {line('Estimated owner payout', row.estimatedOwnerPayoutCents, row.estimateCurrency ?? 'UNKNOWN')}
        {line('Estimated margin · before fees, commissions, taxes, and refunds', row.estimatedMarginCents, row.estimateCurrency ?? 'UNKNOWN')}
      </dl>
    </section> : null}
    {row.dataQualityFlags.length ? <div className="mt-3 text-xs"><DataQualityDetails flags={row.dataQualityFlags} /></div> : null}
  </article>;
}

export default function AdminEarningsClient() {
  const utcToday = new Date().toISOString().slice(0, 10);
  const [filters, setFilters] = useState<EarningsFilters>({
    start: new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10), end: utcToday, currency: 'all', status: 'all',
  });
  const [report, setReport] = useState<AdminEarningsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reservationPage, setReservationPage] = useState(0);
  const [eventPage, setEventPage] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(null); setReport(null);
    fetch(`/api/admin/reports/earnings?${earningsFiltersQuery(filters)}`, { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => {
        const payload = await response.json() as Payload;
        if (!response.ok || 'error' in payload) throw new Error('error' in payload ? payload.error : 'Unable to load report.');
        setReport(payload.report);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Unable to load report.');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [filters]);

  const reservationRows = report?.rows ?? EMPTY_RESERVATIONS;
  const eventRows = report?.events ?? EMPTY_EVENTS;
  const undatedEventRows = report?.undatedEvents ?? EMPTY_EVENTS;
  const reservationPageCount = Math.max(1, Math.ceil(reservationRows.length / PER_PAGE));
  const eventPageCount = Math.max(1, Math.ceil(eventRows.length / PER_PAGE));
  const visibleReservations = useMemo(() => reservationRows.slice(reservationPage * PER_PAGE, (reservationPage + 1) * PER_PAGE), [reservationRows, reservationPage]);
  const visibleEvents = useMemo(() => eventRows.slice(eventPage * PER_PAGE, (eventPage + 1) * PER_PAGE), [eventRows, eventPage]);
  const periodTotals = useMemo(() => {
    const map = new Map<string, { incoming: number; outgoing: number; net: number; known: number; unavailable: number }>();
    for (const event of eventRows) {
      const currency = isCurrencyCode(event.currency) ? event.currency : 'Currency unavailable';
      const total = map.get(currency) ?? { incoming: 0, outgoing: 0, net: 0, known: 0, unavailable: 0 };
      if (currency === 'Currency unavailable' || event.cashMovementCents == null) total.unavailable += 1;
      else {
        total.net += event.cashMovementCents;
        total.known += 1;
        if (event.cashMovementCents > 0) total.incoming += event.cashMovementCents;
        if (event.cashMovementCents < 0) total.outgoing += -event.cashMovementCents;
      }
      map.set(currency, total);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [eventRows]);
  const periodAmountLabel = (amount: number, total: { known: number; unavailable: number }, currency: string) =>
    total.known === 0 ? 'Unavailable' : total.unavailable > 0 ? `Known subtotal: ${formatMoney(amount, currency)}` : formatMoney(amount, currency);

  function updateFilter(key: keyof EarningsFilters, value: string) {
    setReservationPage(0); setEventPage(0); setFilters((current) => ({ ...current, [key]: value }));
  }

  const updateSummary = (key: string, label: string) => (
    <div key={key} className="rounded-2xl border border-[#3a3a3a] bg-[#2a2a2a] p-4">
      <dt className="text-xs uppercase tracking-[0.15em] text-[#c8c8d0]">{label}</dt>
      <dd className="mt-2 text-sm font-semibold text-[#ececec]"><TotalLines totals={report?.reservationTotals[key]} /></dd>
    </div>
  );

  return <div className="space-y-5" data-testid="admin-earnings-report">
    <section className="rounded-3xl border border-[#3a3a3a] bg-[#2f2f2f] p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div><p className="text-xs uppercase tracking-[0.3em] text-[#8e8ea0]">Admin · Finance</p>
          <h1 className="mt-1 text-2xl font-semibold !text-white">Earnings report</h1>
          <p className="mt-1 max-w-3xl text-sm text-[#b4b4b4]">Reservation summaries show locked values and recorded payments. Projected reservation margin is guest booking amount minus total owner obligation, before fees, commissions, taxes, and refunds; it is not final earnings or cash received.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={exportHref('reservations', filters)} className="rounded-full border border-[#0d8c6d] bg-[#10a37f] px-4 py-2 text-sm text-white hover:bg-[#0d8c6d]">Download reservation CSV</a>
          <a href={exportHref('transactions', filters)} className="rounded-full border border-[#3a3a3a] bg-[#212121] px-4 py-2 text-sm text-[#ececec] hover:border-[#6a6a6a]">Download transaction CSV</a>
          <a href={exportHref('undated', filters)} className="rounded-full border border-[#3a3a3a] bg-[#212121] px-4 py-2 text-sm text-[#ececec] hover:border-[#6a6a6a]">Download undated CSV</a>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-xs uppercase tracking-[0.15em] text-[#8e8ea0]">Start date (UTC)<input type="date" value={filters.start} onChange={(event) => updateFilter('start', event.target.value)} className="mt-1 block w-full rounded-xl border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm text-[#ececec]" /></label>
        <label className="text-xs uppercase tracking-[0.15em] text-[#8e8ea0]">End date (UTC)<input type="date" value={filters.end} onChange={(event) => updateFilter('end', event.target.value)} className="mt-1 block w-full rounded-xl border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm text-[#ececec]" /></label>
        <label className="text-xs uppercase tracking-[0.15em] text-[#8e8ea0]">Currency<select value={filters.currency} onChange={(event) => updateFilter('currency', event.target.value)} className="mt-1 block w-full rounded-xl border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm text-[#ececec]"><option value="all">All currencies</option>{report?.availableCurrencies.map((currency) => <option key={currency} value={currency}>{isCurrencyCode(currency) ? currency : 'Currency unavailable'}</option>)}</select></label>
        <label className="text-xs uppercase tracking-[0.15em] text-[#8e8ea0]">Reservation / payment status<select value={filters.status} onChange={(event) => updateFilter('status', event.target.value)} className="mt-1 block w-full rounded-xl border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm text-[#ececec]"><option value="all">All statuses</option>{report?.statusOptions.map((status) => <option key={status}>{status}</option>)}</select></label>
      </div>
      <p className="mt-3 text-xs text-[#8e8ea0]">Date basis: reservation summaries use stay check-in date; transaction cash-period totals use verified paid_at timestamps only. Records without a valid paid_at are excluded from dated cash totals and listed separately as undated. Date filters use UTC calendar days. Reservation totals and transaction-period cash totals are separate.</p>
      {error ? <p role="alert" className="mt-3 rounded-xl border border-rose-900 bg-rose-950/40 p-3 text-sm text-rose-200">{error}</p> : null}
      {loading ? <p role="status" className="mt-3 text-sm text-[#b4b4b4]">Loading complete filtered report…</p> : null}
    </section>

    {report ? <>
      <section aria-label="Reservation totals for full filtered result">
        <h2 className="mb-2 text-lg font-semibold !text-white">Reservation summary totals · all filtered rows, all pages</h2>
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {updateSummary('guestBookingCents', 'Guest booking amount')}
          {updateSummary('guestCollectedCents', 'Actual guest payments collected')}
          {updateSummary('recordedRefundsCents', 'Recorded guest refunds / reversals')}
          {updateSummary('ownerBasePayoutCents', 'Owner base payout')}
          {updateSummary('foundersBonusCents', 'Founders bonus')}
          {updateSummary('ownerObligationCents', 'Total owner obligation')}
          {updateSummary('ownerPaymentsCents', 'Actual owner payments')}
          {updateSummary('ownerRemainingCents', 'Remaining owner amount due')}
          {updateSummary('processingFeesCents', 'Recorded processing fees')}
          {updateSummary('affiliateCommissionCents', 'Recorded affiliate commission · USD')}
          {updateSummary('projectedMarginCents', 'Projected reservation margin · before fees, commissions, taxes, and refunds')}
          {updateSummary('recordedCashNetCents', 'Recorded cash net · reservation lifetime')}
        </dl>
        <p className="mt-2 text-xs text-[#8e8ea0]">Reservations outside the selected stay-date range or marked as test listings are excluded: {report.reservationExcludedCount}. A currency total shows included records and records unavailable for that metric. Tax splits are shown in transaction rows and are never included in projected margin.</p>
      </section>

      <section className="rounded-3xl border border-[#3a3a3a] bg-[#2f2f2f] p-5">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg font-semibold !text-white">Reservation financial summaries</h2><p className="text-xs text-[#b4b4b4]">Filtered by stay check-in date · {reservationRows.length} total records</p></div><Pagination page={reservationPage} pages={reservationPageCount} onChange={setReservationPage} /></div>
        {reservationRows.length === 0 ? <p className="py-8 text-center text-sm text-[#b4b4b4]">No reservations match these filters.</p> : <>
          <div className="mt-4 grid gap-3 md:hidden">{visibleReservations.map((row) => <ReservationCard key={`${row.type}-${row.reservationRef}`} row={row} />)}</div>
          <div className="mt-4 overflow-x-auto" tabIndex={0} role="region" aria-label="Reservation financial summaries table; scroll horizontally for all columns"><table className="min-w-[3000px] table-fixed text-left text-xs">
            <colgroup>{['w-60','w-40','w-52',...Array(12).fill('w-40'),'w-80','w-64'].map((width,index) => <col key={index} className={width} />)}</colgroup>
            <thead className="bg-[#242424] text-[11px] font-semibold uppercase tracking-[0.08em] text-[#d7d7df]"><tr>{['Reference / resort','Stay','Status','Guest amount','Collected','Refunds / reversals','Owner base','Founders bonus','Owner obligation','Owner paid','Owner due','Processing fees','Affiliate commission USD','Projected margin · before fees, commissions, taxes, and refunds','Recorded cash net','Listing estimate · not realized','Data quality'].map((title) => <th key={title} className="border-b border-[#50505a] px-3 py-3 align-bottom">{title}</th>)}</tr></thead>
            <tbody>{visibleReservations.map((row) => <tr key={`${row.type}-${row.reservationRef}`} className="border-b border-[#3a3a3a] align-top">
              <td className="px-3 py-3"><a href={row.detailHref} className="font-semibold text-[#ececec] underline-offset-2 hover:underline">{row.reservationRef}</a><p className="mt-1 text-[#8e8ea0]">{row.resort} · {row.type}</p></td>
              <td className="px-3 py-3 text-[#b4b4b4]">{row.stayStart ?? 'Unavailable'}<br />to {row.stayEnd ?? 'Unavailable'}</td><td className="px-3 py-3 text-[#b4b4b4]">{row.status}<br /><span className="text-[#8e8ea0]">{row.paymentStatus}</span></td>
              {[row.guestBookingCents,row.guestCollectedCents,row.recordedRefundsCents,row.ownerBasePayoutCents,row.foundersBonusCents,row.ownerObligationCents,row.ownerPaymentsCents,row.ownerRemainingCents,row.processingFeesCents].map((amount,index) => <td key={index} className="whitespace-nowrap px-3 py-3 text-[#ececec]">{formatMoney(amount,row.currency)}</td>)}
              <td className="whitespace-nowrap px-3 py-3">{formatMoney(row.affiliateCommissionCents,'USD')}</td><td className="whitespace-nowrap px-3 py-3 font-semibold text-[#ececec]">{formatMoney(row.projectedMarginCents,row.currency)}</td><td className="whitespace-nowrap px-3 py-3">{formatMoney(row.recordedCashNetCents,row.currency)}</td>
              <td className="px-3 py-3 text-[#ececec]">{row.earningTreatment === 'listing_estimate' ? <ul className="space-y-1"><li>Guest: {formatMoney(row.estimatedGuestPriceCents,row.estimateCurrency ?? 'UNKNOWN')}</li><li>Owner base: {formatMoney(row.estimatedOwnerBasePayoutCents,row.estimateCurrency ?? 'UNKNOWN')}</li><li>Founders bonus: {formatMoney(row.estimatedFoundersBonusCents,row.estimateCurrency ?? 'UNKNOWN')}</li><li>Owner payout: {formatMoney(row.estimatedOwnerPayoutCents,row.estimateCurrency ?? 'UNKNOWN')}</li><li>Margin before costs: {formatMoney(row.estimatedMarginCents,row.estimateCurrency ?? 'UNKNOWN')}</li></ul> : '—'}</td>
              <td className="px-3 py-3 text-xs"><DataQualityDetails flags={row.dataQualityFlags} /></td>
            </tr>)}</tbody>
          </table></div>
          <p className="mt-3 text-xs text-[#8e8ea0] md:hidden">The mobile cards contain every financial field; use the CSV for a complete accountant-friendly column export.</p>
        </>}
      </section>

      <section className="rounded-3xl border border-[#3a3a3a] bg-[#2f2f2f] p-5">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg font-semibold !text-white">Recorded transaction-period cash</h2><p className="text-xs text-[#b4b4b4]">Filtered by verified paid_at date · {eventRows.length} dated events; {report.undatedEventCount} undated events excluded</p></div><Pagination page={eventPage} pages={eventPageCount} onChange={setEventPage} /></div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{periodTotals.map(([currency,total]) => <div key={currency} className="rounded-2xl border border-[#3a3a3a] bg-[#2a2a2a] p-3 text-sm"><p className="font-semibold text-white">{currency} period net: {periodAmountLabel(total.net,total,currency)}</p><p className="mt-1 text-xs text-[#b4b4b4]">In {periodAmountLabel(total.incoming,total,currency)} · Out {periodAmountLabel(total.outgoing,total,currency)} · {total.known} movements counted · {total.unavailable} unavailable</p></div>)}</div>
        <div className="mt-4 overflow-x-auto"><table className="min-w-[900px] text-left text-xs"><thead className="bg-[#242424] text-[11px] font-semibold uppercase tracking-[0.08em] text-[#d7d7df]"><tr>{['Event reference','Reservation','Date (UTC)','Direction / type','Status','Currency','Amount','Recorded cash movement','Platform split','Owner split','Tax split','Data quality'].map((label) => <th key={label} className="border-b border-[#50505a] px-3 py-3">{label}</th>)}</tr></thead>
          <tbody>{visibleEvents.map((event) => <EventRow key={event.eventId} event={event} />)}</tbody></table></div>
        <p className="mt-2 text-xs text-[#8e8ea0]">Transaction totals cover the complete filtered event set, not only the visible page. Only succeeded transactions with a valid paid_at timestamp contribute dated cash movements. Pending, failed, refunded-without-reversal, or otherwise unrecorded movements are excluded and counted as unavailable.</p>
      </section>

      <section className="rounded-3xl border border-[#3a3a3a] bg-[#2f2f2f] p-5">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg font-semibold !text-white">Undated transaction records</h2><p className="text-xs text-[#b4b4b4]">No valid paid_at timestamp · excluded from dated cash totals · {undatedEventRows.length} records matching currency and status filters</p></div><a href={exportHref('undated', filters)} className="rounded-full border border-[#3a3a3a] bg-[#212121] px-4 py-2 text-sm text-[#ececec] hover:border-[#6a6a6a]">Download undated CSV</a></div>
        {undatedEventRows.length ? <div className="mt-4 overflow-x-auto"><table className="min-w-[900px] text-left text-xs"><thead className="bg-[#242424] text-[11px] font-semibold uppercase tracking-[0.08em] text-[#d7d7df]"><tr>{['Event reference','Reservation','Date (UTC)','Direction / type','Status','Currency','Amount','Recorded cash movement','Platform split','Owner split','Tax split','Data quality'].map((label) => <th key={label} className="border-b border-[#50505a] px-3 py-3">{label}</th>)}</tr></thead><tbody>{undatedEventRows.map((event) => <EventRow key={event.eventId} event={event} />)}</tbody></table></div> : <p className="py-5 text-sm text-[#b4b4b4]">No undated transaction records match these filters.</p>}
        <p className="mt-2 text-xs text-[#8e8ea0]">These records remain visible for reservation history and review. Their created_at values are retained as event metadata but are not treated as payment dates.</p>
      </section>
    </> : null}
  </div>;
}

function Pagination({ page, pages, onChange }: { page: number; pages: number; onChange: (page: number) => void }) {
  return <div className="flex items-center gap-2 text-xs text-[#b4b4b4]"><button type="button" disabled={page <= 0} onClick={() => onChange(page - 1)} className="rounded-lg border border-[#3a3a3a] px-3 py-2 disabled:opacity-40">Previous</button><span>Page {page + 1} of {pages}</span><button type="button" disabled={page + 1 >= pages} onClick={() => onChange(page + 1)} className="rounded-lg border border-[#3a3a3a] px-3 py-2 disabled:opacity-40">Next</button></div>;
}

function EventRow({ event }: { event: EarningsEvent }) {
  const currency = isCurrencyCode(event.currency) ? event.currency : 'Currency unavailable';
  return <tr className="border-b border-[#3a3a3a] align-top"><td className="whitespace-nowrap px-3 py-3 font-mono text-[#b4b4b4]">{event.eventId}</td><td className="px-3 py-3 text-[#ececec]">{event.reservationRef ?? event.bookingId ?? 'Unlinked'}</td><td className="whitespace-nowrap px-3 py-3 text-[#b4b4b4]">{event.transactionDate ?? 'Unavailable'}</td><td className="px-3 py-3 text-[#b4b4b4]">{event.direction ?? '—'} · {event.type ?? '—'}</td><td className="px-3 py-3 text-[#b4b4b4]">{event.status ?? 'Unavailable'}</td><td className="px-3 py-3">{currency}</td><td className="whitespace-nowrap px-3 py-3">{formatMoney(event.amountCents,event.currency)}</td><td className="whitespace-nowrap px-3 py-3 font-semibold text-[#ececec]">{formatMoney(event.cashMovementCents,event.currency)}</td><td className="whitespace-nowrap px-3 py-3">{formatMoney(event.platformSplitCents,event.currency)}</td><td className="whitespace-nowrap px-3 py-3">{formatMoney(event.ownerSplitCents,event.currency)}</td><td className="whitespace-nowrap px-3 py-3">{formatMoney(event.taxSplitCents,event.currency)}</td><td className="px-3 py-3 text-xs"><DataQualityDetails flags={event.dataQualityFlags} /></td></tr>;
}
