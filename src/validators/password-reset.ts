import { z } from "zod";

export const passwordResetRequestSchema = z
  .object({
    email: z.string().trim().email("Enter a valid email address").toLowerCase(),
  })
  .strict();

export const passwordResetConfirmSchema = z
  .object({
    token: z
      .string()
      .trim()
      .min(20, "Invalid or incomplete reset token")
      .max(256, "Invalid reset token"),
    newPassword: z
      .string()
      .min(8, "New password must be at least 8 characters")
      .max(128, "New password must not exceed 128 characters"),
  })
  .strict();
