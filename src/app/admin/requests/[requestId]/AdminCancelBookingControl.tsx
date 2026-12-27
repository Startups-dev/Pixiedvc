'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  pending_match: 'Pending match',
  pending_owner: 'Pending owner',
  matched: 'Matched',
  confirmed: 'Confirmed',
  cancelled: 'Cancelled',
};

export default function AdminCancelBookingControl({
  requestId,
  status,
}: {
  requestId: string;
  status: string | null;
}) {
  const router = useRouter();
  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const statusLabel = STATUS_LABELS[status ?? ''] ?? status ?? 'Unknown';

  async function cancelBooking() {
    if (submittingRef.current || completed || status === 'cancelled') return;
    const confirmed = window.confirm(
      `Cancel booking ${requestId}? Current status: ${statusLabel}. This records a cancellation; it does not delete the booking or release a lock.`,
    );
    if (!confirmed) return;

    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch('/api/admin/guests/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId, status: 'cancelled', note: 'Cancelled by admin.' }),
      });
      const result = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(result.error ?? 'Unable to cancel this booking.');
        submittingRef.current = false;
        setSubmitting(false);
        return;
      }

      setCompleted(true);
      router.refresh();
    } catch {
      setError('Unable to reach the booking status service. Please retry.');
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <section className="rounded-3xl border border-rose-500/20 bg-[#151922] p-5 text-[#e6e8ec]" aria-label="Booking cancellation">
      <p className="text-xs uppercase tracking-[0.3em] text-[#9aa3b2]">Booking status action</p>
      <p className="mt-2 break-all text-sm">
        Booking <span className="font-semibold text-white">{requestId}</span>
      </p>
      <p className="mt-1 text-sm text-[#9aa3b2]">
        Current status: <span className="font-semibold text-[#e6e8ec]">{completed ? 'Cancelled' : statusLabel}</span>
      </p>
      {status === 'cancelled' ? (
        <p className="mt-3 text-sm text-[#9aa3b2]">This booking is already cancelled.</p>
      ) : (
        <button
          type="button"
          onClick={cancelBooking}
          disabled={submitting || completed}
          className="mt-4 min-h-11 rounded-xl border border-rose-400/50 px-4 py-2 text-sm font-semibold text-rose-200 hover:bg-rose-950/40 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? 'Cancelling…' : completed ? 'Cancelled' : 'Cancel booking'}
        </button>
      )}
      {error ? <p className="mt-3 text-sm text-rose-200" role="alert">{error}</p> : null}
    </section>
  );
}
