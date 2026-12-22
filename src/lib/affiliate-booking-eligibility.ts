export type AffiliateBookingMilestoneInput =
  | { bookingType: "ready_stay"; paymentStatus: string | null; bookingStatus: string | null; ownerTransferConfirmedAt: string | null }
  | { bookingType: "matched_stay"; confirmationComplete: boolean; depositDueCents: number; depositPaidCents: number };

export function resolveAffiliateBookingMilestone(input: AffiliateBookingMilestoneInput) {
  if (input.bookingType === "ready_stay") {
    if (input.paymentStatus !== "paid") return { eligible: false as const, reason: "ready_stay_not_paid" };
    if (input.bookingStatus !== "transferred") return { eligible: false as const, reason: "ready_stay_not_transferred" };
    if (!input.ownerTransferConfirmedAt) return { eligible: false as const, reason: "ready_stay_transfer_not_confirmed" };
    return { eligible: true as const, event: "ready_stay_owner_transfer_confirmed" };
  }
  if (!input.confirmationComplete) return { eligible: false as const, reason: "confirmation_incomplete" };
  if (input.depositDueCents > 0 && input.depositPaidCents < input.depositDueCents) return { eligible: false as const, reason: "deposit_not_paid" };
  return { eligible: true as const, event: "matched_stay_confirmation_complete" };
}
