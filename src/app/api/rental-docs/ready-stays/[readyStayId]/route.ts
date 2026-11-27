import { NextResponse } from "next/server";
import { resolveRentalDocumentAccess, RENTAL_DOCUMENT_RESPONSE_HEADERS } from "@/lib/rental-document-access";
import { isRentalDocumentId } from "@/lib/rental-document-path";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ readyStayId: string }> }) {
  const { readyStayId } = await params;
  if (!isRentalDocumentId(readyStayId)) return NextResponse.json({ error: "Not found" }, { status: 404, headers: RENTAL_DOCUMENT_RESPONSE_HEADERS });
  try {
    const result = await resolveRentalDocumentAccess({ readyStayId });
    if (result.status === 200) {
      const mime = result.document.type.split(";")[0];
      const extension = ({ "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg" } as Record<string, string>)[mime];
      return new Response(await result.document.arrayBuffer(), {
        status: 200,
        headers: { ...RENTAL_DOCUMENT_RESPONSE_HEADERS,
          "Content-Type": extension ? mime : "application/octet-stream",
          "Content-Disposition": `attachment; filename="reservation-document.${extension ?? "bin"}"`,
        },
      });
    }
    return NextResponse.json({ error: result.status === 401 ? "Unauthorized" : result.status === 503 ? "Document service unavailable" : "Not found" },
      { status: result.status, headers: RENTAL_DOCUMENT_RESPONSE_HEADERS });
  } catch {
    return NextResponse.json({ error: "Document service unavailable" }, { status: 503, headers: RENTAL_DOCUMENT_RESPONSE_HEADERS });
  }
}
