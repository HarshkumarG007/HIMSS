import { NextResponse, type NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { API_SECURITY_HEADERS, handleApiError, ok } from "@/lib/api-response";
import { getPatientDocumentAccess } from "@/services/ehr-document-service";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string; documentId: string }> }
) {
  try {
    const actor = await requirePermission("documents:read");
    const { id, documentId } = await context.params;
    const wantsDownload = request.nextUrl.searchParams.get("download") === "1";
    const { document, bytes } = await getPatientDocumentAccess(id, documentId, wantsDownload, actor);

    if (!wantsDownload || !bytes) {
      // Strip internal opaque storageKey before returning metadata JSON.
      return ok({
        document: {
          id: document.id,
          category: document.category,
          title: document.title,
          version: document.version,
          supersedesDocumentId: document.supersedesDocumentId,
          fileName: document.fileName,
          mimeType: document.mimeType,
          sizeBytes: document.sizeBytes,
          sha256Hex: document.sha256Hex,
          storageDriver: document.storageDriver,
          expiresAt: document.expiresAt,
          createdAt: document.createdAt,
          uploadedBy: document.uploadedBy,
        },
      });
    }

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        ...API_SECURITY_HEADERS,
        "Content-Type": document.mimeType,
        "Content-Disposition": `attachment; filename="${document.fileName}"`,
        "Content-Length": String(bytes.length),
        "X-Document-Sha256": document.sha256Hex,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
