import { NextResponse, type NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError } from "@/lib/api-response";
import {
  buildBinaryIntegrityHeaders,
  jsonOkWithIntegrity,
} from "@/lib/document-integrity";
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
      return jsonOkWithIntegrity(
        {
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
        },
        { documentSha256: document.sha256Hex }
      );
    }

    const binaryBytes = new Uint8Array(bytes);
    return new NextResponse(binaryBytes, {
      status: 200,
      headers: buildBinaryIntegrityHeaders({
        bytes: binaryBytes,
        mimeType: document.mimeType,
        fileName: document.fileName,
        storedSha256Hex: document.sha256Hex,
      }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
