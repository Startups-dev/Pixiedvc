import { describe, expect, it } from "vitest";
import { resolveReadyStayEffectiveStatus, hasReadyStayPassedBookingCutoff, hasReadyStayExpiredBookingWindow } from "@/lib/ready-stays/effective-status";
import { isPublicReadyStayRow } from "@/lib/ready-stays/visibility";

const NOW = new Date("2026-12-07T12:00:00.000Z");

describe("Ready Stay effective status and cutoff", () => {
  it("keeps checkout eligible throughout its UTC date and expires at the next UTC date", () => {
    expect(hasReadyStayPassedBookingCutoff("2026-12-07", "2026-12-07")).toBe(false);
    expect(hasReadyStayPassedBookingCutoff("2026-12-06", "2026-12-07")).toBe(true);
    expect(hasReadyStayExpiredBookingWindow({ check_out: "2027-01-20", expires_at: "2026-12-07T11:59:59.000Z" }, NOW)).toBe(true);
    expect(resolveReadyStayEffectiveStatus({ status: "active", check_out: "2026-12-08" }, NOW).effectiveStatus).toBe("active");
  });

  it("expires an unsold past listing while keeping test visibility separate", () => {
    const result = resolveReadyStayEffectiveStatus({ status: "test", check_out: "2026-12-06", is_test_listing: true }, NOW);
    expect(result).toMatchObject({ effectiveStatus: "expired", isExpired: true, isBooked: false, isTestListing: true });
    expect(isPublicReadyStayRow({ status: "active", slug: "old", title: "Old", image_url: "image", check_out: "2026-12-06", verification_status: "approved" }, NOW.getTime())).toBe(false);
  });

  it("preserves a sold stay after its dates pass", () => {
    expect(resolveReadyStayEffectiveStatus({ status: "active", check_out: "2026-12-06", booking_status: "paid_waiting_owner_transfer" }, NOW))
      .toMatchObject({ effectiveStatus: "sold", isExpired: false, isBooked: true });
  });

  it("flags a past Ready Stay for review when its unlinked source rental is booked", () => {
    const result = resolveReadyStayEffectiveStatus({
      status: "active",
      check_out: "2026-09-03",
      booking_request_id: null,
      sold_booking_request_id: null,
      source_rental_status: "booked",
    }, NOW);
    expect(result).toMatchObject({
      effectiveStatus: "expired_review",
      isExpired: true,
      isBooked: false,
      bookingStatusNeedsReview: true,
    });
  });

  it("does not reinterpret removed test listings as expired", () => {
    expect(resolveReadyStayEffectiveStatus({ status: "removed", check_out: "2026-12-06", is_test_listing: true }, NOW))
      .toMatchObject({ effectiveStatus: "removed", isExpired: false, isTestListing: true });
  });
});
