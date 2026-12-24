import { z } from "zod";
import { isWithinPasswordByteLimit, MAX_PASSWORD_BYTES } from "@/lib/password";
import { ALL_USER_ROLES } from "@/lib/rbac";

const userRoleSchema = z.enum(ALL_USER_ROLES);

export const loginSchema = z
  .object({
    email: z.string().trim().email("Valid email address is required").toLowerCase(),
    password: z.string().min(1, "Password is required"),
    facilityId: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9_-]{3,64}$/, "Invalid facility identifier")
      .optional(),
  })
  .strict();

export const createUserSchema = z
  .object({
    name: z.string().trim().min(2, "Name must be at least 2 characters").max(120),
    email: z.string().trim().email("Valid email is required").toLowerCase(),
    password: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .max(128)
      .refine(
        isWithinPasswordByteLimit,
        `Password must not exceed ${MAX_PASSWORD_BYTES} UTF-8 bytes`
      ),
    role: userRoleSchema,
    departmentId: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9_-]{3,64}$/, "Invalid department identifier")
      .optional(),
    active: z.boolean().optional().default(true),
  })
  .strict();

export const updateUserSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    role: userRoleSchema.optional(),
    active: z.boolean().optional(),
    password: z
      .string()
      .min(8)
      .max(128)
      .refine(
        isWithinPasswordByteLimit,
        `Password must not exceed ${MAX_PASSWORD_BYTES} UTF-8 bytes`
      )
      .optional(),
  })
  .strict();
