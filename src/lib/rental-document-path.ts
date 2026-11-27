const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isRentalDocumentId(value: string) { return UUID.test(value); }

export function parseRentalDocumentPath(value: unknown) {
  if (typeof value !== "string") return null;
  const parts = value.split("/");
  if (parts.length !== 6 || parts[0] !== "owners" || parts[2] !== "rental-docs" ||
      !UUID.test(parts[1]) || !UUID.test(parts[3]) || !/^[a-z0-9_-]+$/i.test(parts[4]) ||
      !/^[a-z0-9][a-z0-9._-]*$/i.test(parts[5]) || parts[5] === "." || parts[5] === "..") return null;
  return { path: value, ownerId: parts[1], rentalId: parts[3], documentType: parts[4] };
}
