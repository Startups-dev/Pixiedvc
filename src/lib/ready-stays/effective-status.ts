export type ReadyStayStatusEvidence = {
  status: string | null;
  check_out: string | null;
  is_test_listing?: boolean | null;
  booking_request_id?: string | null;
  sold_booking_request_id?: string | null;
  booking_status?: string | null;
  source_rental_status?: string | null;
  expires_at?: string | null;
};

export type ReadyStayEffectiveStatus = {
  storedStatus: string | null;
  effectiveStatus: string | null;
  bookingCutoffPassed: boolean;
  listingExpiryPassed: boolean;
  isExpired: boolean;
  isBooked: boolean;
  isTestListing: boolean;
  bookingStatusNeedsReview: boolean;
};

export function getReadyStayUtcToday(now: Date | number = Date.now()) {
  const date = now instanceof Date ? now : new Date(now);
  return date.toISOString().slice(0, 10);
}

/**
 * Keep the existing Ready Stay booking rule: check-out remains eligible for
 * the whole UTC calendar date, and passes at 00:00 UTC the following day.
 */
export function hasReadyStayPassedBookingCutoff(
  checkOut: string | null | undefined,
  todayUtc = getReadyStayUtcToday(),
) {
  if (!checkOut || !/^\d{4}-\d{2}-\d{2}$/.test(checkOut)) return false;
  return checkOut < todayUtc;
}

export function hasReadyStayExpiredBookingWindow(
  evidence: { check_out: string | null | undefined; expires_at?: string | null },
  now: Date | number = Date.now(),
) {
  const date = now instanceof Date ? now : new Date(now);
  if (hasReadyStayPassedBookingCutoff(evidence.check_out, getReadyStayUtcToday(date))) return true;
  if (!evidence.expires_at) return false;
  const expiresAt = new Date(evidence.expires_at);
  return Number.isFinite(expiresAt.getTime()) && expiresAt.getTime() <= date.getTime();
}

const BOOKED_BOOKING_STATUSES = new Set([
  "paid_waiting_owner_transfer",
  "transferred",
  "completed",
]);

export function resolveReadyStayEffectiveStatus(
  evidence: ReadyStayStatusEvidence,
  now: Date | number = Date.now(),
) : ReadyStayEffectiveStatus {
  const date = now instanceof Date ? now : new Date(now);
  const todayUtc = getReadyStayUtcToday(date);
  const bookingCutoffPassed = hasReadyStayPassedBookingCutoff(evidence.check_out, todayUtc);
  const expiresAt = evidence.expires_at ? new Date(evidence.expires_at) : null;
  const listingExpiryPassed = Boolean(expiresAt && Number.isFinite(expiresAt.getTime()) && expiresAt.getTime() <= date.getTime());
  const isBooked = evidence.status === "sold" ||
    Boolean(evidence.sold_booking_request_id) ||
    BOOKED_BOOKING_STATUSES.has(evidence.booking_status ?? "");
  const dateExpired = bookingCutoffPassed || listingExpiryPassed;
  const isExpired = !isBooked && (evidence.status === "expired" || (dateExpired && evidence.status !== "removed"));
  const bookingStatusNeedsReview = isExpired && evidence.source_rental_status === "booked";
  const effectiveStatus = isBooked
    ? "sold"
    : bookingStatusNeedsReview
      ? "expired_review"
    : isExpired && evidence.status !== "removed"
      ? "expired"
      : evidence.status;

  return {
    storedStatus: evidence.status,
    effectiveStatus,
    bookingCutoffPassed,
    listingExpiryPassed,
    isExpired,
    isBooked,
    isTestListing: Boolean(evidence.is_test_listing) || evidence.status === "test",
    bookingStatusNeedsReview,
  };
}
