import { describe, expect, test } from "vitest";

import { canOwnerViewMatchGuestContact, isOwnerRentalDocumentStoragePath } from "./security";

describe("owner security helpers", () => {
  test("hides match guest contact details until an accepted or rental-backed workflow exists", () => {
    expect(canOwnerViewMatchGuestContact({ matchStatus: "pending_owner", rentalId: null })).toBe(false);
    expect(canOwnerViewMatchGuestContact({ matchStatus: "declined", rentalId: null })).toBe(false);
    expect(canOwnerViewMatchGuestContact({ matchStatus: "accepted", rentalId: null })).toBe(true);
    expect(canOwnerViewMatchGuestContact({ matchStatus: "booked", rentalId: null })).toBe(true);
    expect(canOwnerViewMatchGuestContact({ matchStatus: "pending_owner", rentalId: "33333333-3333-4333-8333-333333333333" })).toBe(true);
  });

  test("accepts only authenticated owner rental document storage paths", () => {
    expect(
      isOwnerRentalDocumentStoragePath({
        storagePath: "owners/11111111-1111-4111-8111-111111111111/rental-docs/33333333-3333-4333-8333-333333333333/disney_confirmation_email/file.pdf",
        userId: "11111111-1111-4111-8111-111111111111",
        rentalId: "33333333-3333-4333-8333-333333333333",
      }),
    ).toBe(true);

    expect(
      isOwnerRentalDocumentStoragePath({
        storagePath: "owners/22222222-2222-4222-8222-222222222222/rental-docs/33333333-3333-4333-8333-333333333333/disney_confirmation_email/file.pdf",
        userId: "11111111-1111-4111-8111-111111111111",
        rentalId: "33333333-3333-4333-8333-333333333333",
      }),
    ).toBe(false);

    expect(
      isOwnerRentalDocumentStoragePath({
        storagePath: "owners/11111111-1111-4111-8111-111111111111/rental-docs/44444444-4444-4444-8444-444444444444/disney_confirmation_email/file.pdf",
        userId: "11111111-1111-4111-8111-111111111111",
        rentalId: "33333333-3333-4333-8333-333333333333",
      }),
    ).toBe(false);
  });
});
