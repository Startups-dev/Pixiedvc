import { describe, expect, it } from "vitest";

import { canAuthenticatedUserContinueReadyStayBooking } from "@/lib/ready-stays/booking-access";

const nowMs = Date.parse("2026-12-25T18:00:00.000Z");
const bookingId = "booking-lock-1";
const guestId = "guest-1";

function stay(overrides: Record<string, unknown> = {}) {
  return {
    id: "ready-stay-1",
    status: "active",
    slug: "saratoga",
    title: "Saratoga Springs",
    image_url: "https://example.test/saratoga.jpg",
    check_out: "2027-01-20",
    expires_at: null,
    verification_status: "approved",
    locked_until: "2026-12-25T18:15:00.000Z",
    booking_request_id: bookingId,
    lock_session_id: bookingId,
    sold_booking_request_id: null,
    owner: { lifecycle_status: "active" },
    ...overrides,
  };
}

function access(overrides: Record<string, unknown> = {}) {
  return canAuthenticatedUserContinueReadyStayBooking({
    stay: stay(overrides.stay as Record<string, unknown> | undefined),
    booking: { id: bookingId, renter_id: guestId },
    authenticatedUserId: guestId,
    suppliedLockId: bookingId,
    isAdmin: false,
    nowMs,
    ...(overrides.args as object | undefined),
  });
}

describe("Ready Stay locked-booking access", () => {
  it("allows the authenticated renter who owns the active linked lock", () => {
    expect(access()).toBe(true);
  });

  it("denies another authenticated guest even with the lock id", () => {
    expect(
      canAuthenticatedUserContinueReadyStayBooking({
        stay: stay(),
        booking: { id: bookingId, renter_id: guestId },
        authenticatedUserId: "guest-2",
        suppliedLockId: bookingId,
        isAdmin: false,
        nowMs,
      }),
    ).toBe(false);
  });

  it("denies a mismatched booking or lock token", () => {
    expect(
      canAuthenticatedUserContinueReadyStayBooking({
        stay: stay(),
        booking: { id: "different-booking", renter_id: guestId },
        authenticatedUserId: guestId,
        suppliedLockId: bookingId,
        isAdmin: false,
        nowMs,
      }),
    ).toBe(false);
    expect(access({ stay: { lock_session_id: "different-lock" } })).toBe(false);
  });

  it("denies expired locks, sold listings, and listings past the booking cutoff", () => {
    expect(access({ stay: { locked_until: "2026-12-25T17:59:59.000Z" } })).toBe(false);
    expect(access({ stay: { sold_booking_request_id: "another-booking" } })).toBe(false);
    expect(access({ stay: { check_out: "2026-12-24" } })).toBe(false);
  });

  it("requires a booking-bound lock even when a listing is publicly available", () => {
    expect(
      canAuthenticatedUserContinueReadyStayBooking({
        stay: stay({ locked_until: null, booking_request_id: null, lock_session_id: null }),
        booking: null,
        authenticatedUserId: guestId,
        suppliedLockId: "",
        isAdmin: false,
        nowMs,
      }),
    ).toBe(false);
  });
});
