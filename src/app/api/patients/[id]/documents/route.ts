import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { listPatientDocuments, registerPatientDocument } from "@/services/ehr-document-service";
import { registerPatientDocumentSchema } from "@/validators/ehr-documents";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("documents:read");
    const { id } = await context.params;
    const documents = await listPatientDocuments(id, actor);
    return ok({ documents });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("documents:write");
    const { id } = await context.params;
    // Allow up to 16 MB JSON payload only when uploading base64 private document bytes
    const body = await readJsonBody(request, 16 * 1024 * 1024);
    const parsed = registerPatientDocumentSchema.parse(body);
    const document = await registerPatientDocument(id, parsed, actor);
    return created({ document });
  } catch (error) {
    return handleApiError(error);
  }
}
