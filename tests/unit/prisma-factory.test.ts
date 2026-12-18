import { describe, expect, it } from "vitest";
import {
  extractP2002TargetString,
  normalizePgConnectionString,
} from "@/lib/prisma-factory";

describe("Prisma 7 PostgreSQL driver-adapter helpers", () => {
  it("upgrades sslmode=require to verify-full unless uselibpqcompat=true is set", () => {
    const neonUrl =
      "postgresql://hims_app:secret@ep-demo-pooler.us-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require";
    const normalized = new URL(normalizePgConnectionString(neonUrl));
    expect(normalized.searchParams.get("sslmode")).toBe("verify-full");
    expect(normalized.searchParams.get("channel_binding")).toBe("require");

    const compatUrl =
      "postgresql://hims_app:secret@ep-demo.us-east-1.aws.neon.tech/neondb?sslmode=require&uselibpqcompat=true";
    expect(new URL(normalizePgConnectionString(compatUrl)).searchParams.get("sslmode")).toBe(
      "require"
    );
  });

  it("preserves sslmode=disable, local non-TLS URLs, and empty values cleanly", () => {
    const local = "postgresql://postgres:postgres@localhost:5432/himss_ci";
    expect(normalizePgConnectionString(local)).toBe(local);

    const disabled = "postgresql://postgres:postgres@127.0.0.1:55433/himss_perf?sslmode=disable";
    expect(normalizePgConnectionString(disabled)).toBe(disabled);

    expect(normalizePgConnectionString("   ")).toBe("");
  });

  it("extracts P2002 constraint index & field names across both Prisma 6 targets and Prisma 7 driverAdapterError", () => {
    const legacyTarget = extractP2002TargetString({
      meta: { target: ["admissionId"] },
      message: "Unique failed",
    });
    expect(legacyTarget).toContain("admissionId");

    const adapterIndex = extractP2002TargetString({
      meta: {
        driverAdapterError: {
          cause: {
            constraint: { index: "uniq_active_admission_patient" },
          },
        },
      },
      message:
        "Unique constraint failed on the constraint: `uniq_active_admission_patient`",
    });
    expect(adapterIndex).toContain("uniq_active_admission_patient");

    const adapterFields = extractP2002TargetString({
      meta: {
        driverAdapterError: {
          cause: {
            constraint: { fields: ["email"] },
          },
        },
      },
    });
    expect(adapterFields).toContain("email");
  });
});
