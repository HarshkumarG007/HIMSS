import { ZodError, z } from "zod";

export const paginationQuerySchema = z.object({
  q: z.string().trim().max(120).optional().default(""),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

function parseStrictIntParam(
  raw: string | null,
  field: "page" | "limit",
  fallback: number
): number {
  if (raw === null) return fallback;
  const trimmed = raw.trim();
  if (trimmed === "") return fallback;
  if (!/^-?\d+$/.test(trimmed)) {
    throw new ZodError([
      {
        code: "custom",
        path: [field],
        message: `${field} must be an integer`,
      },
    ]);
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) {
    throw new ZodError([
      {
        code: "custom",
        path: [field],
        message: `${field} must be a valid integer`,
      },
    ]);
  }
  return parsed;
}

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
      page: parseStrictIntParam(searchParams.get("page"), "page", 1),
      limit: parseStrictIntParam(searchParams.get("limit"), "limit", defaultLimit),
    },
    defaultLimit
  );
  return { page, limit };
}

export const phoneSchema = z
  .string()
  .transform((v) => v.normalize("NFKC").trim())
  .pipe(
    z
      .string()
      .min(7, "Phone number must be at least 7 characters")
      .max(20, "Phone number must be at most 20 characters")
      .regex(/^[+\d\s\-()]+$/, "Phone number contains invalid characters")
      .refine((v) => {
        const d = v.replace(/\D/g, "");
        return d.length >= 7 && d.length <= 15;
      }, "Phone number must contain 7 to 15 digits")
  );
