import { describe, expect, it } from "vitest";
import {
  AUDIT_EXPORT_SCHEMA_VERSION,
  AUDIT_EXPORT_SCHEMA_VERSION_V2,
  AUDIT_GENESIS_PREV_HASH,
  buildAuditExportBundle,
  computeDbAuditRecordHash,
  verifyAuditExportBundle,
  verifyDbAuditChain,
} from "@/lib/audit-export";

describe("Phase 17.3-B — Audit Integrity v2 (Versioned Tenant-Bound Hashes)", () => {
  it("preserves historical v1 verification while binding organizationId and facilityId in v2 hashes", () => {
    const baseTs = "2026-12-19T08:00:00.000Z";
    const v1Row = {
      id: "aud_v1_1",
      dbSeq: 1n,
      organizationId: "org_a",
      facilityId: "fac_a",
      hashVersion: 1 as const,
      actorUserId: "u_1",
      action: "PATIENT_CREATED",
      entityType: "Patient",
      entityId: "pat_1",
      details: { ok: true },
      createdAt: baseTs,
    };
    const v1Hash = computeDbAuditRecordHash(v1Row, AUDIT_GENESIS_PREV_HASH);

    // v1 intentionally ignores tenant columns (historical contract preserved!)
    const v1DifferentTenantHash = computeDbAuditRecordHash(
      { ...v1Row, organizationId: "org_b", facilityId: "fac_b" },
      AUDIT_GENESIS_PREV_HASH
    );
    expect(v1DifferentTenantHash).toBe(v1Hash);

    // v2 strictly binds organizationId and facilityId into the SHA-256 preimage
    const v2Row = {
      id: "aud_v2_2",
      dbSeq: 726n,
      organizationId: "org_a",
      facilityId: "fac_a",
      hashVersion: 2 as const,
      actorUserId: "u_1",
      action: "PATIENT_CREATED",
      entityType: "Patient",
      entityId: "pat_1",
      details: { ok: true },
      createdAt: baseTs,
    };
    const v2Hash = computeDbAuditRecordHash(v2Row, v1Hash);
    expect(v2Hash).not.toBe(
      computeDbAuditRecordHash({ ...v2Row, organizationId: "org_b" }, v1Hash)
    );
    expect(v2Hash).not.toBe(
      computeDbAuditRecordHash({ ...v2Row, facilityId: "fac_b" }, v1Hash)
    );

    // Mixed historical v1 -> v2 contiguous chain verifies cleanly (even with non-reused seq gap 1 -> 726!)
    const chainOk = verifyDbAuditChain(
      [
        { ...v1Row, dbPrevHash: AUDIT_GENESIS_PREV_HASH, dbRecordHash: v1Hash },
        { ...v2Row, dbPrevHash: v1Hash, dbRecordHash: v2Hash },
      ],
      { requireContiguousLinks: true, disallowVersionDowngrade: true }
    );
    expect(chainOk).toEqual({ ok: true, verifiedCount: 2, errors: [] });

    // Tampering tenant ID on v2 fails verification
    const tamperedTenant = verifyDbAuditChain(
      [
        { ...v1Row, dbPrevHash: AUDIT_GENESIS_PREV_HASH, dbRecordHash: v1Hash },
        { ...v2Row, facilityId: "fac_spoof", dbPrevHash: v1Hash, dbRecordHash: v2Hash },
      ],
      { requireContiguousLinks: true, disallowVersionDowngrade: true }
    );
    expect(tamperedTenant.ok).toBe(false);
    expect(tamperedTenant.errors.join(";")).toContain("DB_HASH_MISMATCH");

    // Version downgrade v2 -> v1 is rejected
    const v1Downgrade = {
      ...v1Row,
      id: "aud_bad_down",
      dbSeq: 727n,
      hashVersion: 1 as const,
    };
    const downgradeHash = computeDbAuditRecordHash(v1Downgrade, v2Hash);
    const downgradeCheck = verifyDbAuditChain(
      [
        { ...v2Row, dbPrevHash: v1Hash, dbRecordHash: v2Hash },
        { ...v1Downgrade, dbPrevHash: v2Hash, dbRecordHash: downgradeHash },
      ],
      { requireContiguousLinks: true, disallowVersionDowngrade: true }
    );
    expect(downgradeCheck.ok).toBe(false);
    expect(downgradeCheck.errors.join(";")).toContain("DB_HASH_VERSION_DOWNGRADE");

    // Sequence reuse / regression (726 -> 726 or 726 -> 725) is rejected
    const reuseRow = { ...v2Row, id: "aud_reuse", dbSeq: 726n };
    const reuseHash = computeDbAuditRecordHash(reuseRow, v2Hash);
    const reuseCheck = verifyDbAuditChain(
      [
        { ...v2Row, dbPrevHash: v1Hash, dbRecordHash: v2Hash },
        { ...reuseRow, dbPrevHash: v2Hash, dbRecordHash: reuseHash },
      ],
      { requireContiguousLinks: true }
    );
    expect(reuseCheck.ok).toBe(false);
    expect(reuseCheck.errors.join(";")).toContain("DB_SEQ_REUSE_OR_OUT_OF_ORDER");
  });

  it("verifies both historical v1.0.0 and new v2.0.0 export bundles and catches tenant tampering", () => {
    const sample = [
      {
        id: "aud_1",
        dbSeq: 10n,
        organizationId: "org_1",
        facilityId: "fac_1",
        actorUserId: "u_1",
        action: "BILL_CREATED",
        entityType: "Bill",
        entityId: "b_1",
        details: { paise: 50000 },
        createdAt: "2026-12-19T08:10:00.000Z",
      },
    ];

    const v1Bundle = buildAuditExportBundle(sample, {
      exportId: "exp_v1",
      ordering: "seq ASC",
      signing: { mode: "unsigned" },
    });
    expect(v1Bundle.manifest.metadata.schemaVersion).toBe(AUDIT_EXPORT_SCHEMA_VERSION);
    expect(
      verifyAuditExportBundle({
        jsonlContent: v1Bundle.jsonlContent,
        manifest: v1Bundle.manifest,
        allowUnsigned: true,
      }).valid
    ).toBe(true);

    const v2Bundle = buildAuditExportBundle(sample, {
      exportId: "exp_v2",
      ordering: "seq ASC",
      hashVersion: 2,
      signing: { mode: "unsigned" },
    });
    expect(v2Bundle.manifest.metadata.schemaVersion).toBe(AUDIT_EXPORT_SCHEMA_VERSION_V2);
    expect(v2Bundle.manifest.metadata.hashVersion).toBe(2);
    expect(
      verifyAuditExportBundle({
        jsonlContent: v2Bundle.jsonlContent,
        manifest: v2Bundle.manifest,
        allowUnsigned: true,
      }).valid
    ).toBe(true);

    // Mutate facilityId inside v2 JSONL -> must fail both digest and RECORD_HASH_MISMATCH
    const tamperedJsonl = v2Bundle.jsonlContent.replace('"fac_1"', '"fac_2"');
    const tamperedRes = verifyAuditExportBundle({
      jsonlContent: tamperedJsonl,
      manifest: v2Bundle.manifest,
      allowUnsigned: true,
    });
    expect(tamperedRes.valid).toBe(false);
    expect(tamperedRes.errors.join(";")).toContain("RECORD_HASH_MISMATCH");

    // Mixing a v1 record into a v2 manifest must be rejected
    const mixedJsonl = v2Bundle.jsonlContent.replace('"hashVersion":2', '"hashVersion":1');
    const mixedRes = verifyAuditExportBundle({
      jsonlContent: mixedJsonl,
      manifest: v2Bundle.manifest,
      allowUnsigned: true,
    });
    expect(mixedRes.valid).toBe(false);
    expect(mixedRes.errors.join(";")).toContain("HASH_VERSION_MISMATCH");
  });
});
