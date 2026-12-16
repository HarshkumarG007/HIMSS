import { z } from "zod";

export const paginationQuerySchema = z.object({
  q: z.string().trim().max(120).optional().default(""),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

export function normalizePagination(
  params?: { page?: number; limit?: number },
  defaultLimit = 100
): { page: number; limit: number; skip: number } {
  const safeDefault = Math.min(100, Math.max(1, Math.floor(defaultLimit)));
  const rawPage = params?.page;
  const rawLimit = params?.limit;
  const page =
    typeof rawPage === "number" && Number.isFinite(rawPage) && rawPage >= 1
      ? Math.floor(rawPage)
      : 1;
  const limit =
    typeof rawLimit === "number" && Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(100, Math.floor(rawLimit))
      : safeDefault;
  return { page, limit, skip: (page - 1) * limit };
}

export function parseListPagination(
  searchParams: URLSearchParams,
  defaultLimit = 100
): { page: number; limit: number } {
  const { page, limit } = normalizePagination(
    {
      page: Number(searchParams.get("page") ?? 1),
      limit: Number(searchParams.get("limit") ?? defaultLimit),
    },
    defaultLimit
  );
  return { page, limit };
}

export const phoneSchema = z
  .string()
  .trim()
  .min(7, "Phone number must be at least 7 characters")
  .max(20, "Phone number must be at most 20 characters")
  .regex(/^[+\d\s\-()]+$/, "Phone number contains invalid characters");
