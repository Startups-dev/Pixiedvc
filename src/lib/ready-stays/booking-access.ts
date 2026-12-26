import { isAdminOrPublicReadyStayRow, type ReadyStayVisibilityRow } from "@/lib/ready-stays/visibility";

export type ReadyStayBookingAccessRow = Omit<ReadyStayVisibilityRow, "owner"> & {
  owner?: unknown;
  booking_request_id?: string | null;
  lock_session_id?: string | null;
  sold_booking_request_id?: string | null;
};

export type ReadyStayBookingOwner = {
  id: string;
  renter_id: string | null;
};

export function canAuthenticatedUserContinueReadyStayBooking(input: {
  stay: ReadyStayBookingAccessRow;
  booking: ReadyStayBookingOwner | null;
  authenticatedUserId: string;
  suppliedLockId: string;
  isAdmin: boolean;
  nowMs?: number;
}) {
  const { stay, booking, authenticatedUserId, suppliedLockId, isAdmin } = input;
  const nowMs = input.nowMs ?? Date.now();
  const visibilityRow = stay as ReadyStayVisibilityRow;
  const eligibleWithoutTemporaryLock = isAdminOrPublicReadyStayRow(
    { ...visibilityRow, locked_until: null },
    isAdmin,
    nowMs,
  );
  const activeLock = Boolean(stay.locked_until && Date.parse(stay.locked_until) > nowMs);
  const ownedLock = Boolean(
    booking &&
      booking.renter_id === authenticatedUserId &&
      suppliedLockId === booking.id &&
      stay.booking_request_id === booking.id &&
      stay.lock_session_id === booking.id &&
      activeLock,
  );

  return Boolean(
    eligibleWithoutTemporaryLock &&
      !stay.sold_booking_request_id &&
      ownedLock,
  );
}
