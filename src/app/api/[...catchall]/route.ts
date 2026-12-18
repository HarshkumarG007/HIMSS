import { handleApiError } from "@/lib/api-response";
import { notFound } from "@/lib/errors";

export const dynamic = "force-dynamic";

function apiNotFound() {
  return handleApiError(notFound("API endpoint not found"));
}

export async function GET() {
  return apiNotFound();
}

export async function POST() {
  return apiNotFound();
}

export async function PUT() {
  return apiNotFound();
}

export async function PATCH() {
  return apiNotFound();
}

export async function DELETE() {
  return apiNotFound();
}
