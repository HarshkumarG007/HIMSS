import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/password";
import { signSessionToken, verifySessionToken } from "@/lib/auth";
import { createUserSchema, loginSchema } from "@/validators/auth";

describe("Password hashing and verification", () => {
  it("hashes password and verifies match/mismatch", async () => {
    const hash = await hashPassword("Admin@1234");
    expect(hash).not.toBe("Admin@1234");
    expect(await verifyPassword("Admin@1234", hash)).toBe(true);
    expect(await verifyPassword("WrongPassword", hash)).toBe(false);
  });
});

describe("JWT session tokens", () => {
  it("signs and verifies valid session token", async () => {
    const token = await signSessionToken({
      sub: "user_123",
      role: "ADMIN",
      name: "System Administrator",
    });

    const verified = await verifySessionToken(token);
    expect(verified).toEqual({
      sub: "user_123",
      role: "ADMIN",
      name: "System Administrator",
    });
  });

  it("returns null for tampered tokens", async () => {
    const verified = await verifySessionToken("invalid.token.value");
    expect(verified).toBeNull();
  });
});

describe("Auth Zod validators", () => {
  it("normalizes login email to lowercase", () => {
    const parsed = loginSchema.parse({
      email: "  Admin@HIMS.Demo ",
      password: "secret",
    });
    expect(parsed.email).toBe("admin@hims.demo");
  });

  it("enforces password length >= 8 when creating users", () => {
    const res = createUserSchema.safeParse({
      name: "Test User",
      email: "test@hims.demo",
      password: "short",
      role: "RECEPTION",
    });
    expect(res.success).toBe(false);
  });
});
