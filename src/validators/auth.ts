import { z } from "zod";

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
      .max(128),
    role: z.enum(["ADMIN", "RECEPTION", "DOCTOR"]),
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
    role: z.enum(["ADMIN", "RECEPTION", "DOCTOR"]).optional(),
    active: z.boolean().optional(),
    password: z.string().min(8).max(128).optional(),
  })
  .strict();
