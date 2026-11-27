import { parseRentalDocumentPath } from "@/lib/rental-document-path";

export function canOwnerViewMatchGuestContact({
  matchStatus,
  rentalId,
}: {
  matchStatus: string | null | undefined;
  rentalId?: string | null;
}) {
  return matchStatus === "accepted" || matchStatus === "booked" || Boolean(rentalId);
}

export function isOwnerRentalDocumentStoragePath({
  storagePath,
  userId,
  rentalId,
}: {
  storagePath: string;
  userId: string;
  rentalId: string;
}) {
  const path = parseRentalDocumentPath(storagePath);
  return path?.ownerId === userId && path.rentalId === rentalId;
}
