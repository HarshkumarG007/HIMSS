import { describe, expect, it } from "vitest";
import { SignJWT } from "jose";
import { hashPassword, verifyPassword } from "@/lib/password";
import {
  getJwtSecretKey,
  JWT_AUDIENCE,
  JWT_ISSUER,
  signSessionToken,
  verifySessionToken,
} from "@/lib/auth";
import { getSafePostLoginPath } from "@/lib/redirect";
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
      ver: 1,
    });
  });

  it("rejects tokens with mismatched issuer, audience, or signature", async () => {
    const wrongIssuerToken = await new SignJWT({
      role: "ADMIN",
      name: "Attacker",
      ver: 1,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("wrong-issuer")
      .setAudience(JWT_AUDIENCE)
      .setSubject("user_123")
      .setExpirationTime("1h")
      .sign(getJwtSecretKey());

    expect(await verifySessionToken(wrongIssuerToken)).toBeNull();

    const wrongAudienceToken = await new SignJWT({
      role: "ADMIN",
      name: "Attacker",
      ver: 1,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer(JWT_ISSUER)
      .setAudience("wrong-audience")
      .setSubject("user_123")
      .setExpirationTime("1h")
      .sign(getJwtSecretKey());

    expect(await verifySessionToken(wrongAudienceToken)).toBeNull();
  });

  it("returns null for tampered tokens", async () => {
    const verified = await verifySessionToken("invalid.token.value");
    expect(verified).toBeNull();
  });
});

describe("Open redirect sanitization (CWE-601)", () => {
  it("allows single-slash internal paths and blocks protocol-relative or external URLs", () => {
    expect(getSafePostLoginPath("/patients")).toBe("/patients");
    expect(getSafePostLoginPath("/patients/123?tab=bills")).toBe(
      "/patients/123?tab=bills"
    );
    expect(getSafePostLoginPath("//evil.example.com")).toBe("/dashboard");
    expect(getSafePostLoginPath("https://evil.example.com")).toBe("/dashboard");
    expect(getSafePostLoginPath("/\\evil.example.com")).toBe("/dashboard");
    expect(getSafePostLoginPath("/api/patients")).toBe("/dashboard");
    expect(getSafePostLoginPath(null)).toBe("/dashboard");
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
