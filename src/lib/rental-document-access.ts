import "server-only";

import { isUserAdmin } from "@/lib/admin";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { parseRentalDocumentPath } from "@/lib/rental-document-path";

export const RENTAL_DOCUMENT_BUCKET = "rental-docs";
export const RENTAL_DOCUMENT_RESPONSE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "Pragma": "no-cache",
  "Referrer-Policy": "no-referrer",
  "Vary": "Cookie",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox; default-src 'none'",
};

// References are record IDs, never caller-supplied paths or URLs. Storage is
// contacted only after current owner/admin authorization and path binding.
export async function resolveRentalDocumentAccess(reference: { documentId: string } | { readyStayId: string }) {
  const session = await createSupabaseServerClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return { status: 401 as const };
  const admin = getSupabaseAdminClient();
  if (!admin) return { status: 503 as const };
  // Never trust an editable profile role before the DB assignment guard exists.
  // Strong current Auth claims/configured emails work during application-first rollout.
  let isAdmin = isUserAdmin({ appRole: user.app_metadata?.role, email: user.email });
  if (!isAdmin) {
    const { data: guardedProfileAdmin, error } = await admin.rpc("rental_document_profile_admin", { p_user_id: user.id });
    if (error && error.code !== "PGRST202" && error.code !== "42883") return { status: 503 as const };
    isAdmin = !error && guardedProfileAdmin === true;
  }

  let rentalId: string;
  let path: string | null;
  let readyStayOwner: string | null = null;
  if ("readyStayId" in reference) {
    const { data: stay, error } = await admin.from("ready_stays")
      .select("rental_id, owner_id, reservation_proof_path").eq("id", reference.readyStayId).maybeSingle();
    if (error) return { status: 503 as const };
    if (!stay || (!isAdmin && stay.owner_id !== user.id)) return { status: 404 as const };
    rentalId = stay.rental_id;
    readyStayOwner = stay.owner_id;
    path = stay.reservation_proof_path;
  } else {
    const { data: document, error } = await admin.from("rental_documents")
      .select("rental_id, storage_path").eq("id", reference.documentId).maybeSingle();
    if (error) return { status: 503 as const };
    if (!document) return { status: 404 as const };
    rentalId = document.rental_id;
    path = document.storage_path;
  }

  const { data: rental, error: rentalError } = await admin.from("rentals")
    .select("owner_user_id").eq("id", rentalId).maybeSingle();
  if (rentalError) return { status: 503 as const };
  if (!rental || (!isAdmin && rental.owner_user_id !== user.id) ||
      (readyStayOwner != null && readyStayOwner !== rental.owner_user_id)) return { status: 404 as const };

  if (!path && "readyStayId" in reference) {
    const { data: fallback, error } = await admin.from("rental_documents")
      .select("storage_path").eq("rental_id", rentalId).eq("type", "disney_confirmation_email")
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (error) return { status: 503 as const };
    path = fallback?.storage_path ?? null;
  }
  const parsed = parseRentalDocumentPath(path);
  if (!parsed || parsed.ownerId !== rental.owner_user_id || parsed.rentalId !== rentalId ||
      ("readyStayId" in reference && parsed.documentType !== "disney_confirmation_email")) return { status: 404 as const };

  // Fetch only a validated object name in this fixed bucket, never a stored URL.
  const { data, error } = await admin.storage.from(RENTAL_DOCUMENT_BUCKET).download(parsed.path);
  if (error || !data) return { status: 404 as const };
  if (data.size > 10 * 1024 * 1024) return { status: 503 as const };
  return { status: 200 as const, document: data };
}
