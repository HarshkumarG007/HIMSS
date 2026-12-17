import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  JWT_AUDIENCE,
  JWT_ISSUER,
  SESSION_COOKIE_NAME,
  signSessionToken,
  verifySessionToken,
} from "@/lib/session-token";
import * as auth from "@/lib/auth";

describe("Proxy middleware trace & dependency isolation", () => {
  it("keeps src/proxy.ts and src/lib/session-token.ts free of Prisma imports", () => {
    const proxySrc = fs.readFileSync(
      path.join(process.cwd(), "src/proxy.ts"),
      "utf8"
    );
    const tokenSrc = fs.readFileSync(
      path.join(process.cwd(), "src/lib/session-token.ts"),
      "utf8"
    );

    const importPattern =
      /(?:from|require\s*\(|import\s*\()\s*["']([^"']*(?:prisma|@\/lib\/auth))["']/i;

    expect(proxySrc).toContain("@/lib/session-token");
    expect(proxySrc).not.toMatch(importPattern);
    expect(tokenSrc).not.toMatch(importPattern);
  });

  it("preserves identical JWT exports and round-trip verification between session-token and auth", async () => {
    expect(auth.SESSION_COOKIE_NAME).toBe(SESSION_COOKIE_NAME);
    expect(auth.JWT_ISSUER).toBe(JWT_ISSUER);
    expect(auth.JWT_AUDIENCE).toBe(JWT_AUDIENCE);
    expect(auth.verifySessionToken).toBe(verifySessionToken);
    expect(auth.signSessionToken).toBe(signSessionToken);

    const token = await signSessionToken({
      sub: "user_proxy_1",
      role: "RECEPTION",
      name: "Reception Desk",
      ver: 3,
    });
    const decoded = await verifySessionToken(token);
    expect(decoded).toEqual({
      sub: "user_proxy_1",
      role: "RECEPTION",
      name: "Reception Desk",
      ver: 3,
    });
  });
});
