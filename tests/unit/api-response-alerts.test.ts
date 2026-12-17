import { describe, expect, it, vi } from "vitest";
import { handleApiError } from "@/lib/api-response";

describe("Operational DB Error & Security Alert Logging", () => {
  it("emits structured [DB_SECURITY_ALERT] JSON on Postgres 42501 permission/trigger errors without leaking details in HTTP response", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = handleApiError(
        new Error('Raw query failed. Code: `42501`. Message: `ERROR: permission denied for table AuditLog`')
      );
      const body = await res.json();

      expect(res.status).toBe(500);
      expect(body.error.code).toBe("INTERNAL_ERROR");
      expect(JSON.stringify(body)).not.toContain("AuditLog");
      expect(errSpy).toHaveBeenCalledWith(
        "[DB_SECURITY_ALERT]",
        expect.stringContaining('"category":"POSTGRES_PRIVILEGE_OR_TRIGGER_VIOLATION"')
      );
    } finally {
      errSpy.mockRestore();
    }
  });

  it("emits structured [DB_CONNECTIVITY_ALERT] JSON on P1001/P1002 database connectivity failures", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = handleApiError(new Error("P1001: Can't reach database server at host:5432"));
      const body = await res.json();

      expect(res.status).toBe(500);
      expect(body.error.code).toBe("INTERNAL_ERROR");
      expect(errSpy).toHaveBeenCalledWith(
        "[DB_CONNECTIVITY_ALERT]",
        expect.stringContaining('"category":"POSTGRES_UNREACHABLE"')
      );
    } finally {
      errSpy.mockRestore();
    }
  });
});
