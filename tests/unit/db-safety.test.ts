import { describe, expect, it } from "vitest";
import { assertSafeDemoReset, isLocalDatabaseUrl } from "@/lib/db-safety";

describe("Database destructive-operation safety guards", () => {
  it("distinguishes local development hosts from remote cloud hosts", () => {
    expect(
      isLocalDatabaseUrl("postgresql://hims:pass@localhost:55432/hims_db")
    ).toBe(true);
    expect(
      isLocalDatabaseUrl("postgresql://hims:pass@127.0.0.1:5432/hims_db")
    ).toBe(true);
    expect(
      isLocalDatabaseUrl(
        "postgresql://user:pass@ep-raspy-fire-pooler.us-east-1.aws.neon.tech/neondb"
      )
    ).toBe(false);
  });

  it("refuses demo reset without ALLOW_DEMO_RESET=true or during NODE_ENV=production", () => {
    expect(() =>
      assertSafeDemoReset({
        databaseUrl: "postgresql://hims:pass@localhost:5432/hims_db",
        allowDemoReset: undefined,
        nodeEnv: "development",
      })
    ).toThrow(/ALLOW_DEMO_RESET="true"/);

    expect(() =>
      assertSafeDemoReset({
        databaseUrl: "postgresql://hims:pass@localhost:5432/hims_db",
        allowDemoReset: "true",
        nodeEnv: "production",
      })
    ).toThrow(/NODE_ENV=production/);
  });

  it("blocks remote database wipe unless CONFIRM_DB_HOST explicitly matches host", () => {
    const neonUrl =
      "postgresql://user:pass@ep-raspy-fire-123.us-east-1.aws.neon.tech/neondb?sslmode=require";

    expect(() =>
      assertSafeDemoReset({
        databaseUrl: neonUrl,
        allowDemoReset: "true",
        nodeEnv: "development",
      })
    ).toThrow(/CONFIRM_DB_HOST/);

    expect(() =>
      assertSafeDemoReset({
        databaseUrl: neonUrl,
        allowDemoReset: "true",
        confirmDbHost: "wrong-host.neon.tech",
        nodeEnv: "development",
      })
    ).toThrow(/CONFIRM_DB_HOST/);

    const okRemote = assertSafeDemoReset({
      databaseUrl: neonUrl,
      allowDemoReset: "true",
      confirmDbHost: "ep-raspy-fire-123.us-east-1.aws.neon.tech",
      nodeEnv: "development",
    });
    expect(okRemote.isLocal).toBe(false);
  });

  it("permits local database reset when ALLOW_DEMO_RESET=true and non-production", () => {
    const okLocal = assertSafeDemoReset({
      databaseUrl: "postgresql://hims:pass@localhost:55432/hims_db",
      allowDemoReset: "true",
      nodeEnv: "development",
    });
    expect(okLocal).toEqual({ hostname: "localhost", isLocal: true });
  });
});
