import { describe, expect, it } from "vitest";
import { resolveAffiliateBookingMilestone } from "@/lib/affiliate-booking-eligibility";

describe("affiliate booking-type milestones", () => {
  it("requires Ready Stay payment and confirmed owner transfer", () => {
    expect(resolveAffiliateBookingMilestone({ bookingType: "ready_stay", paymentStatus: "paid", bookingStatus: "paid_waiting_owner_transfer", ownerTransferConfirmedAt: null }))
      .toEqual({ eligible: false, reason: "ready_stay_not_transferred" });
    expect(resolveAffiliateBookingMilestone({ bookingType: "ready_stay", paymentStatus: "paid", bookingStatus: "transferred", ownerTransferConfirmedAt: "2026-01-01T00:00:00Z" }))
      .toEqual({ eligible: true, event: "ready_stay_owner_transfer_confirmed" });
    expect(resolveAffiliateBookingMilestone({ bookingType: "ready_stay", paymentStatus: "pending", bookingStatus: "transferred", ownerTransferConfirmedAt: "2026-01-01T00:00:00Z" }))
      .toEqual({ eligible: false, reason: "ready_stay_not_paid" });
  });

  it("requires the matched-stay confirmation milestone and all required deposit", () => {
    expect(resolveAffiliateBookingMilestone({ bookingType: "matched_stay", confirmationComplete: false, depositDueCents: 5000, depositPaidCents: 5000 }))
      .toEqual({ eligible: false, reason: "confirmation_incomplete" });
    expect(resolveAffiliateBookingMilestone({ bookingType: "matched_stay", confirmationComplete: true, depositDueCents: 5000, depositPaidCents: 4000 }))
      .toEqual({ eligible: false, reason: "deposit_not_paid" });
    expect(resolveAffiliateBookingMilestone({ bookingType: "matched_stay", confirmationComplete: true, depositDueCents: 0, depositPaidCents: 0 }))
      .toEqual({ eligible: true, event: "matched_stay_confirmation_complete" });
  });
});
