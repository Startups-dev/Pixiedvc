'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { calculateReadyStayPayoutBreakdown } from '@/lib/ready-stays/payout-calculation';
import { resolveReadyStayEffectiveStatus } from '@/lib/ready-stays/effective-status';

type ResortOption = {
  id: string;
  name: string;
  slug: string | null;
};

export type ReadyStayRow = {
  id: string;
  slug: string | null;
  title: string | null;
  short_description: string | null;
  status: 'draft' | 'active' | 'test' | 'sold' | 'expired' | 'paused' | 'removed';
  verification_status: 'not_submitted' | 'proof_uploaded' | 'submitted' | 'approved' | 'rejected' | null;
  verification_submitted_at: string | null;
  verification_approved_at: string | null;
  verification_rejected_at: string | null;
  verification_review_notes: string | null;
  reservation_proof_path: string | null;
  reservation_proof_name: string | null;
  reservation_proof_uploaded_at: string | null;
  reservation_proof_public_url?: string | null;
  featured: boolean;
  priority: number;
  sort_override: number | null;
  placement_home: boolean;
  placement_resort: boolean;
  placement_search: boolean;
  check_in: string;
  check_out: string;
  points: number;
  sleeps: number | null;
  image_url: string | null;
  badge: string | null;
  cta_label: string | null;
  href: string | null;
  expires_at: string | null;
  is_test_listing?: boolean | null;
  source_rental_status?: string | null;
  sold_booking_request_id?: string | null;
  booking_request_id?: string | null;
  owner_id: string;
  rental_id: string;
  resort_id: string;
  room_type: string;
  calculator_view_code?: string | null;
  view_label?: string | null;
  owner?: { display_name?: string | null } | null;
  season_type: string;
  owner_price_per_point_cents: number;
  founding_bonus_per_point_cents?: number | null;
  locked_owner_base_rate_per_point_cents?: number | null;
  locked_owner_founding_bonus_per_point_cents?: number | null;
  locked_owner_total_rate_per_point_cents?: number | null;
  locked_owner_total_cents?: number | null;
  guest_price_per_point_cents: number;
  original_guest_price_per_point_cents: number | null;
  price_reduced_at: string | null;
  created_at: string;
  updated_at: string;
  resorts?: {
    name?: string | null;
    slug?: string | null;
  } | null;
};

type Props = {
  rows: ReadyStayRow[];
  resorts: ResortOption[];
};

const STATUS_OPTIONS: ReadyStayRow['status'][] = ['draft', 'active', 'test', 'sold', 'expired', 'paused', 'removed'];

type RowEditor = {
  id: string;
  title: string;
  slug: string;
  status: ReadyStayRow['status'];
  featured: boolean;
  priority: number;
  sort_override: string;
  placement_home: boolean;
  placement_resort: boolean;
  placement_search: boolean;
  image_url: string;
  badge: string;
  cta_label: string;
  href: string;
  sleeps: number;
  expires_at: string;
  owner_price_per_point_cents: number;
  guest_price_per_point_cents: number;
  original_guest_price_per_point_cents: number;
  price_reduced_at: string;
};

function toEditor(row: ReadyStayRow): RowEditor {
  return {
    id: row.id,
    title: row.title ?? '',
    slug: row.slug ?? '',
    status: row.status,
    featured: Boolean(row.featured),
    priority: Number(row.priority ?? 0),
    sort_override: row.sort_override == null ? '' : String(row.sort_override),
    placement_home: Boolean(row.placement_home),
    placement_resort: Boolean(row.placement_resort),
    placement_search: Boolean(row.placement_search),
    image_url: row.image_url ?? row.reservation_proof_public_url ?? '',
    badge: row.badge ?? '',
    cta_label: row.cta_label ?? '',
    href: row.href ?? '',
    sleeps: Number(row.sleeps ?? 4),
    expires_at: row.expires_at ? row.expires_at.slice(0, 16) : '',
    owner_price_per_point_cents: Number(row.owner_price_per_point_cents ?? 0),
    guest_price_per_point_cents: Number(row.guest_price_per_point_cents ?? 0),
    original_guest_price_per_point_cents: Number(
      row.original_guest_price_per_point_cents ?? row.guest_price_per_point_cents ?? 0,
    ),
    price_reduced_at: row.price_reduced_at ? row.price_reduced_at.slice(0, 16) : "",
  };
}

function isoOrNull(value: string) {
  const trimmed = value.trim();
  return trimmed ? new Date(trimmed).toISOString() : null;
}

function formatDateRange(checkIn: string, checkOut: string) {
  return `${checkIn} → ${checkOut}`;
}

function formatCurrencyFromCents(value: number) {
  return `$${(value / 100).toFixed(2)}`;
}

function PricingLine({ label, rate, total, emphasis = false }: {
  label: string; rate: number | null; total: number | null; emphasis?: boolean;
}) {
  return (
    <tr className={emphasis ? 'border-t border-slate-600 bg-[#26343a] font-semibold text-white' : 'border-t border-[#3a3a3a] text-slate-200'}>
      <th scope="row" className="py-2 pl-3 pr-2 text-left font-medium">{label}</th>
      <td className="px-2 py-2 text-right tabular-nums">{rate == null ? '—' : formatCurrencyFromCents(rate)}</td>
      <td className={`py-2 pl-2 pr-3 text-right tabular-nums ${emphasis ? 'text-base font-bold' : ''}`}>{total == null ? '—' : formatCurrencyFromCents(total)}</td>
    </tr>
  );
}

function isDateExpired(row: Pick<ReadyStayRow, 'status' | 'check_out'> & Partial<Pick<ReadyStayRow, 'expires_at' | 'sold_booking_request_id' | 'is_test_listing' | 'source_rental_status'>>) {
  const effective = resolveReadyStayEffectiveStatus(row);
  return effective.isExpired && !effective.isBooked;
}

function rowNeedsReview(row: ReadyStayRow) {
  return !isHistoricalReadyStay(row) && !isDateExpired(row) && (row.status === 'draft' || row.verification_status === 'proof_uploaded');
}

export function isHistoricalReadyStay(row: Pick<ReadyStayRow, 'status' | 'verification_status'> & Partial<Pick<ReadyStayRow, 'check_out' | 'expires_at' | 'sold_booking_request_id' | 'is_test_listing' | 'source_rental_status'>>) {
  return row.verification_status === 'rejected' || ['sold', 'expired', 'removed'].includes(row.status) || (row.check_out ? isDateExpired({ ...row, check_out: row.check_out, expires_at: row.expires_at ?? null, sold_booking_request_id: row.sold_booking_request_id, is_test_listing: row.is_test_listing }) : false);
}

export function canEditReadyStayPricing(row: Pick<ReadyStayRow, 'status' | 'verification_status'> & Partial<Pick<ReadyStayRow, 'check_out' | 'expires_at' | 'sold_booking_request_id' | 'is_test_listing' | 'source_rental_status'>>) {
  return !isHistoricalReadyStay(row) && ['active', 'test', 'paused'].includes(row.status);
}

export function canSoftRemoveReadyStay(row: Pick<ReadyStayRow, 'status' | 'verification_status'> & Partial<Pick<ReadyStayRow, 'check_out' | 'expires_at' | 'sold_booking_request_id' | 'is_test_listing' | 'source_rental_status'>>) {
  return !isHistoricalReadyStay(row) && ['active', 'test', 'paused'].includes(row.status);
}

function getAdminStatusLabel(row: ReadyStayRow) {
  const effective = resolveReadyStayEffectiveStatus(row);
  if (effective.bookingStatusNeedsReview) return 'Expired listing — booking status needs review';
  if (effective.isExpired && !effective.isBooked) return effective.isTestListing ? 'test listing · expired — not booked' : 'expired — not booked';
  if (rowNeedsReview(row)) return 'submitted';
  if (row.status === 'active') return 'live';
  if (row.status === 'sold') return 'sold';
  if (row.verification_status === 'rejected') return 'needs info';
  return row.status;
}

export default function AdminReadyStaysManager({ rows, resorts }: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedbackId, setFeedbackId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [createLoading, setCreateLoading] = useState(false);

  const [createForm, setCreateForm] = useState({
    owner_id: '',
    rental_id: '',
    resort_id: resorts[0]?.id ?? '',
    check_in: '',
    check_out: '',
    points: 0,
    room_type: '',
    season_type: 'normal',
    owner_price_per_point_cents: 0,
    guest_price_per_point_cents: 0,
    status: 'draft' as ReadyStayRow['status'],
    slug: '',
    title: '',
    short_description: '',
    sleeps: 4,
    image_url: '',
    badge: 'Ready to Book',
    cta_label: 'View Stay',
    href: '',
    featured: false,
    priority: 0,
    sort_override: '',
    placement_home: true,
    placement_resort: true,
    placement_search: false,
    expires_at: '',
  });

  const [editors, setEditors] = useState<Record<string, RowEditor>>(() => {
    const next: Record<string, RowEditor> = {};
    rows.forEach((row) => {
      next[row.id] = toEditor(row);
    });
    return next;
  });

  const sortedRows = useMemo(() => {
    return [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
  }, [rows]);
  function setRowEditor(id: string, patch: Partial<RowEditor>) {
    setEditors((prev) => ({
      ...prev,
      [id]: {
        ...prev[id],
        ...patch,
      },
    }));
  }

function updateRowOwnerPrice(id: string, nextOwnerPrice: number) {
    const owner = Number.isFinite(nextOwnerPrice) ? Math.max(0, Math.round(nextOwnerPrice * 100)) : 0;
    setRowEditor(id, {
      owner_price_per_point_cents: owner,
    });
  }

  async function createRow() {
    setFeedbackId(null);
    if (!createForm.owner_id || !createForm.rental_id || !createForm.resort_id) {
      setError('owner_id, rental_id, and resort are required.');
      return;
    }
    if (!createForm.check_in || !createForm.check_out || !createForm.room_type) {
      setError('check_in, check_out, and room_type are required.');
      return;
    }

    setCreateLoading(true);
    setError(null);
    setNotice(null);

    try {
      const response = await fetch('/api/admin/ready-stays', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...createForm,
          sort_override: createForm.sort_override === '' ? null : Number(createForm.sort_override),
          expires_at: createForm.expires_at ? isoOrNull(createForm.expires_at) : null,
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? 'Unable to create Ready Stay.');
        setCreateLoading(false);
        return;
      }

      setCreateLoading(false);
      setShowCreate(false);
      setNotice('Ready Stay created.');
      router.refresh();
    } catch {
      setError('Unable to create Ready Stay. Please try again.');
      setCreateLoading(false);
    }
  }

  async function removeListing(id: string) {
    if (!window.confirm('Remove this listing from public/admin active controls?')) return;

    setFeedbackId(id);
    setBusyId(id);
    setError(null);
    setNotice(null);

    try {
      const response = await fetch('/api/admin/ready-stays', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });

      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? 'Unable to remove this listing.');
        setBusyId(null);
        return;
      }

      setBusyId(null);
      setNotice('Listing removed.');
      router.refresh();
    } catch {
      setError('Unable to remove this listing. Please try again.');
      setBusyId(null);
    }
  }

  async function approveSubmission(id: string) {
    setFeedbackId(id);
    setBusyId(id);
    setError(null);
    setNotice(null);

    try {
      const response = await fetch(`/api/admin/ready-stays/${id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });

      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? 'Unable to approve this Ready Stay.');
        setBusyId(null);
        return;
      }

      setBusyId(null);
      setNotice('Ready Stay approved and published.');
      router.refresh();
    } catch {
      setError('Unable to approve this Ready Stay. Please try again.');
      setBusyId(null);
    }
  }

  async function rejectSubmission(id: string) {
    const reason = window.prompt('Reason for denial');
    if (!reason || !reason.trim()) return;

    setFeedbackId(id);
    setBusyId(id);
    setError(null);
    setNotice(null);

    try {
      const response = await fetch(`/api/admin/ready-stays/${id}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason.trim() }),
      });

      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? 'Unable to deny this Ready Stay.');
        setBusyId(null);
        return;
      }

      setBusyId(null);
      setNotice('Owner notified and Ready Stay returned for more information.');
      router.refresh();
    } catch {
      setError('Unable to deny this Ready Stay. Please try again.');
      setBusyId(null);
    }
  }

  return (
    <div className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold" style={{ color: '#64748b' }}>Manage live placements</h2>
          <p className="text-sm text-[#b4b4b4]">Toggle visibility, featured state, ordering, and lower guest-facing listing prices when needed.</p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((prev) => !prev)}
          className="min-h-11 rounded-full bg-[#10a37f] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0d8c6d]"
        >
          {showCreate ? 'Hide Create Form' : 'Create Ready Stay'}
        </button>
      </div>

      {!feedbackId && error ? <p role="alert" className="rounded-xl border border-[#7f1d1d] bg-[#450a0a] px-3 py-2 text-sm text-[#fecaca]">{error}</p> : null}
      {!feedbackId && notice ? <p role="status" className="rounded-xl border border-[#064e3b] bg-[#022c22] px-3 py-2 text-sm text-[#a7f3d0]">{notice}</p> : null}

      {showCreate ? (
        <section className="grid gap-3 rounded-2xl border border-[#3a3a3a] bg-[#2f2f2f] p-4 md:grid-cols-2">
          <input className="rounded-lg border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm" placeholder="owner_id" value={createForm.owner_id} onChange={(e) => setCreateForm((p) => ({ ...p, owner_id: e.target.value }))} />
          <input className="rounded-lg border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm" placeholder="rental_id" value={createForm.rental_id} onChange={(e) => setCreateForm((p) => ({ ...p, rental_id: e.target.value }))} />
          <select className="rounded-lg border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm" value={createForm.resort_id} onChange={(e) => setCreateForm((p) => ({ ...p, resort_id: e.target.value }))}>
            {resorts.map((resort) => (
              <option key={resort.id} value={resort.id}>{resort.name}</option>
            ))}
          </select>
          <select className="rounded-lg border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm" value={createForm.status} onChange={(e) => setCreateForm((p) => ({ ...p, status: e.target.value as ReadyStayRow['status'] }))}>
            {STATUS_OPTIONS.map((status) => (<option key={status} value={status}>{status}</option>))}
          </select>
          <input type="date" className="rounded-lg border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm" value={createForm.check_in} onChange={(e) => setCreateForm((p) => ({ ...p, check_in: e.target.value }))} />
          <input type="date" className="rounded-lg border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm" value={createForm.check_out} onChange={(e) => setCreateForm((p) => ({ ...p, check_out: e.target.value }))} />
          <input className="rounded-lg border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm" placeholder="title" value={createForm.title} onChange={(e) => setCreateForm((p) => ({ ...p, title: e.target.value }))} />
          <input className="rounded-lg border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm" placeholder="slug" value={createForm.slug} onChange={(e) => setCreateForm((p) => ({ ...p, slug: e.target.value }))} />
          <input className="rounded-lg border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm" placeholder="room_type" value={createForm.room_type} onChange={(e) => setCreateForm((p) => ({ ...p, room_type: e.target.value }))} />
          <input className="rounded-lg border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm" placeholder="season_type" value={createForm.season_type} onChange={(e) => setCreateForm((p) => ({ ...p, season_type: e.target.value }))} />
          <input type="number" className="rounded-lg border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm" placeholder="points" value={createForm.points} onChange={(e) => setCreateForm((p) => ({ ...p, points: Number(e.target.value) }))} />
          <input type="number" className="rounded-lg border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm" placeholder="sleeps" value={createForm.sleeps} onChange={(e) => setCreateForm((p) => ({ ...p, sleeps: Number(e.target.value) }))} />
          <input type="number" className="rounded-lg border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm" placeholder="owner_price_per_point_cents" value={createForm.owner_price_per_point_cents} onChange={(e) => setCreateForm((p) => ({ ...p, owner_price_per_point_cents: Number(e.target.value) }))} />
          <input type="number" className="rounded-lg border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm" placeholder="guest_price_per_point_cents" value={createForm.guest_price_per_point_cents} onChange={(e) => setCreateForm((p) => ({ ...p, guest_price_per_point_cents: Number(e.target.value) }))} />
          <input className="md:col-span-2 rounded-lg border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm" placeholder="image_url" value={createForm.image_url} onChange={(e) => setCreateForm((p) => ({ ...p, image_url: e.target.value }))} />
          <input className="md:col-span-2 rounded-lg border border-[#3a3a3a] bg-[#212121] px-3 py-2 text-sm" placeholder="href (optional)" value={createForm.href} onChange={(e) => setCreateForm((p) => ({ ...p, href: e.target.value }))} />
          <div className="md:col-span-2 flex flex-wrap gap-3 text-xs text-[#b4b4b4]">
            <label className="inline-flex items-center gap-2"><input type="checkbox" checked={createForm.featured} onChange={(e) => setCreateForm((p) => ({ ...p, featured: e.target.checked }))} /> Featured</label>
            <label className="inline-flex items-center gap-2"><input type="checkbox" checked={createForm.placement_home} onChange={(e) => setCreateForm((p) => ({ ...p, placement_home: e.target.checked }))} /> Home</label>
            <label className="inline-flex items-center gap-2"><input type="checkbox" checked={createForm.placement_resort} onChange={(e) => setCreateForm((p) => ({ ...p, placement_resort: e.target.checked }))} /> Resort</label>
            <label className="inline-flex items-center gap-2"><input type="checkbox" checked={createForm.placement_search} onChange={(e) => setCreateForm((p) => ({ ...p, placement_search: e.target.checked }))} /> Search</label>
          </div>
          <div className="md:col-span-2 flex justify-end">
            <button type="button" onClick={createRow} disabled={createLoading} className="min-h-11 rounded-full bg-[#10a37f] px-5 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {createLoading ? 'Creating…' : 'Create Ready Stay'}
            </button>
          </div>
          <p className="md:col-span-2 text-[11px] text-[#8e8ea0]">
            Guest listing price is set separately from the owner base payout. Changing the base does not change guest price; Home placement is enabled by default for launch visibility.
          </p>
        </section>
      ) : null}

      <div className="grid gap-4">
        {sortedRows.map((row) => {
          const editor = editors[row.id] ?? toEditor(row);
          const rowBusy = busyId === row.id;
          const requiresApproval = rowNeedsReview(row);
          const ownerBaseRateCents = row.locked_owner_base_rate_per_point_cents ?? editor.owner_price_per_point_cents;
          const ownerBasePerPoint = ownerBaseRateCents / 100;
          const foundingBonusPerPointCents = Math.max(0, Number(
            row.locked_owner_founding_bonus_per_point_cents ?? row.founding_bonus_per_point_cents ?? 0,
          ));
          const payoutBreakdown = calculateReadyStayPayoutBreakdown({
            points: row.points,
            ownerBaseRatePerPointCents: ownerBaseRateCents,
            foundingBonusPerPointCents,
            guestPricePerPointCents: editor.guest_price_per_point_cents,
            lockedOwnerTotalRatePerPointCents: row.locked_owner_total_rate_per_point_cents,
            lockedOwnerTotalCents: row.locked_owner_total_cents,
          });
          const hannaMarginPerPointCents = row.points > 0 && payoutBreakdown.hannaMarginAfterBonusCents != null
            ? payoutBreakdown.hannaMarginAfterBonusCents / row.points : null;
          const nights = Math.max(0, Math.round((Date.parse(row.check_out) - Date.parse(row.check_in)) / 86400000));
          const isDeclined = row.verification_status === 'rejected';
          const isAccepted = row.status === 'active' && !isDateExpired(row);
          const canEditPricing = canEditReadyStayPricing(row);
          const canRemove = canSoftRemoveReadyStay(row);

          return (
            <article id={`ready-stay-${row.id}`} key={row.id} aria-labelledby={`stay-title-${row.id}`} aria-busy={rowBusy}
              className="min-w-0 scroll-mt-24 rounded-2xl border border-[#3a3a3a] bg-[#2f2f2f] p-4 sm:p-5">
              <header className="min-w-0 space-y-2">
                <div className="min-w-0 space-y-1">
                  <h3 id={`stay-title-${row.id}`} className="text-lg font-semibold !text-slate-100">{row.resorts?.name ?? row.resort_id}</h3>
                  <p className="text-sm text-slate-300">{row.room_type}{` · ${row.view_label || (row.calculator_view_code ? `View: ${row.calculator_view_code}` : 'View not provided')}`}</p>
                  <p className="text-sm text-slate-300">{formatDateRange(row.check_in, row.check_out)}</p>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium text-slate-100">{nights} {nights === 1 ? 'night' : 'nights'} · {row.points} points</p>
                  <span className="rounded-full border border-slate-600 bg-[#212121] px-3 py-1 text-xs font-semibold text-slate-200">
                    {requiresApproval ? 'Review needed' : getAdminStatusLabel(row)}
                  </span>
                </div>
              </header>

              <div className="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-x-5 gap-y-2 border-y border-[#454545] py-3">
                <div className="min-w-0 text-sm">
                  <p className="text-slate-300"><span className="font-medium text-slate-100">Owner: </span>{row.owner?.display_name || row.owner_id}</p>
                  <p className={foundingBonusPerPointCents > 0 ? 'mt-1 text-emerald-300' : 'mt-1 text-slate-400'}>
                    {foundingBonusPerPointCents > 0 ? 'Founders Club · Bonus included for this stay' : 'No Founders Club bonus for this stay'}
                  </p>
                </div>
                {row.reservation_proof_public_url ? (
                  <a href={row.reservation_proof_public_url} target="_blank" rel="noreferrer"
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-500 px-3 py-2 text-sm font-semibold text-white underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300">
                    View reservation proof <span aria-hidden="true">↗</span>
                  </a>
                ) : <p className="py-2 text-sm text-rose-300">Reservation proof unavailable</p>}
              </div>

              <div className="mt-4 grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:gap-6">
                <section className="min-w-0" aria-label="Pricing breakdown">
                  <table className="w-full table-fixed text-[13px] sm:text-sm">
                    <caption className="pb-2 text-left text-sm font-semibold text-slate-100">Pricing breakdown</caption>
                    <colgroup><col className="w-[47%]" /><col className="w-[24%]" /><col className="w-[29%]" /></colgroup>
                    <thead className="text-xs text-slate-400">
                      <tr><th scope="col" className="pb-2 pl-3 text-left font-medium">Item</th><th scope="col" className="px-2 pb-2 text-right font-medium">Per point</th><th scope="col" className="pb-2 pr-3 text-right font-medium">Stay total</th></tr>
                    </thead>
                    <tbody>
                      <PricingLine label="Guest price" rate={payoutBreakdown.guestPricePerPointCents} total={payoutBreakdown.guestTotalCents} />
                      <PricingLine label="Owner base payout" rate={payoutBreakdown.ownerBaseRatePerPointCents} total={payoutBreakdown.ownerBaseTotalCents} />
                      {foundingBonusPerPointCents > 0 ? <PricingLine label="Founders Club bonus" rate={payoutBreakdown.foundingBonusPerPointCents} total={payoutBreakdown.foundingBonusTotalCents} /> : null}
                      <PricingLine label="Total owner payout" rate={payoutBreakdown.ownerTotalRatePerPointCents} total={payoutBreakdown.ownerTotalCents} emphasis />
                      <PricingLine label="Hanna margin before fees" rate={hannaMarginPerPointCents} total={payoutBreakdown.hannaMarginAfterBonusCents} emphasis />
                    </tbody>
                  </table>
                </section>

                <section className="min-w-0 space-y-3" aria-label="Review and management">
                  <h4 className="text-sm font-semibold !text-slate-100">{requiresApproval ? 'Review reservation' : 'Listing management'}</h4>
                  {feedbackId === row.id && error ? <p role="alert" className="rounded-lg border border-rose-800 bg-rose-950 px-3 py-2 text-sm text-rose-200">{error}</p> : null}
                  {feedbackId === row.id && notice ? <p role="status" className="rounded-lg border border-emerald-800 bg-emerald-950 px-3 py-2 text-sm text-emerald-200">{notice}</p> : null}
                  {rowBusy ? <p role="status" className="text-sm text-slate-300">Saving changes…</p> : null}
                  {canEditPricing ? (
                    <div className="rounded-xl border border-[#3a3a3a] bg-[#212121] p-3">
                      <p className="text-[11px] uppercase tracking-[0.2em] text-[#8e8ea0]">Adjust Owner Base Payout / Point</p>
                      <input
                        type="number"
                        step="0.01"
                        aria-label="Adjust owner base payout per point"
                        className="mt-2 min-h-11 w-full min-w-0 rounded border border-[#3a3a3a] bg-[#2f2f2f] px-3 py-2 text-base text-[#ececec]"
                        value={ownerBasePerPoint}
                        onChange={(e) => updateRowOwnerPrice(row.id, Number(e.target.value))}
                        placeholder="owner payout / pt"
                      />
                    </div>
                  ) : null}

                  <div className="flex flex-wrap gap-3">
                    {requiresApproval ? (
                      <>
                        <button
                          type="button"
                          disabled={rowBusy}
                          onClick={() => approveSubmission(row.id)}
                          className="min-h-11 rounded-full bg-[#10a37f] px-5 py-2 text-sm font-semibold text-white disabled:opacity-50"
                        >
                          {rowBusy ? 'Saving…' : 'Accept'}
                        </button>
                        <button
                          type="button"
                          disabled={rowBusy}
                          onClick={() => rejectSubmission(row.id)}
                          className="min-h-11 rounded-full border border-[#7f1d1d] bg-[#450a0a] px-5 py-2 text-sm font-semibold text-[#fecaca] disabled:opacity-50"
                        >
                          Decline
                        </button>
                      </>
                    ) : isDateExpired(row) ? (
                      <div className="rounded-xl border border-slate-700 bg-[#212121] px-4 py-3 text-sm text-slate-300">
                        {resolveReadyStayEffectiveStatus(row).bookingStatusNeedsReview
                          ? 'This listing expired, but its linked rental is marked booked. Review the rental booking and payout records.'
                          : 'This listing expired and cannot be approved or republished.'}
                      </div>
                    ) : isAccepted ? (
                      <>
                        <div className="rounded-xl border border-emerald-800/60 bg-emerald-950/40 px-4 py-3 text-sm text-emerald-200">
                          Listing accepted.
                        </div>
                        {canRemove ? (
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => removeListing(row.id)}
                            className="min-h-11 rounded-full border border-slate-600 bg-transparent px-4 py-2 text-sm font-semibold text-slate-200 disabled:opacity-50"
                          >
                            Remove Listing
                          </button>
                        ) : null}
                      </>
                    ) : isDeclined ? (
                      <>
                        <div className="space-y-3 rounded-xl border border-rose-800/60 bg-rose-950/30 px-4 py-3 text-sm text-rose-200">
                          <p>Listing declined.</p>
                          {row.verification_review_notes ? (
                            <div className="rounded-lg border border-rose-900/60 bg-black/10 px-3 py-2 text-rose-100">
                              <p className="text-[11px] uppercase tracking-[0.2em] text-rose-300">Notes</p>
                              <p className="mt-2 text-sm">{row.verification_review_notes}</p>
                            </div>
                          ) : null}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="rounded-xl border border-slate-700 bg-[#212121] px-4 py-3 text-sm text-[#b4b4b4]">
                          Listing status saved.
                        </div>
                        {canRemove ? (
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => removeListing(row.id)}
                            className="min-h-11 rounded-full border border-slate-600 bg-transparent px-4 py-2 text-sm font-semibold text-slate-200 disabled:opacity-50"
                          >
                            Remove Listing
                          </button>
                        ) : null}
                      </>
                    )}
                  </div>
                </section>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
