/**
 * Explicit PostgreSQL catalog verifier for custom indexes, CHECK constraints, triggers, and foreign keys
 * that Prisma schema drift (`migrate diff`) does not natively verify.
 * Usage: npm run verify:pg-objects
 */
import { createPgPrismaClient } from "../src/lib/prisma-factory";

const prisma = createPgPrismaClient(process.env.DATABASE_URL || "");

const REQUIRED_PARTIAL_INDEXES = [
  "uniq_doctor_active_appointment_slot",
  "uniq_active_admission_patient",
  "uniq_active_admission_bed",
] as const;

const REQUIRED_E1_INDEXES = [
  "LoginAttempt_lockedUntil_idx",
  "LoginAttempt_updatedAt_idx",
  "Patient_canonicalName_canonicalPhone_idx",
  "Consultation_authoredByUserId_idx",
] as const;

const REQUIRED_GATE3_INDEXES = [
  "Patient_createdAt_idx",
  "Appointment_scheduledAt_idx",
  "Admission_attendingDoctorId_admissionAt_idx",
  "Bill_createdAt_idx",
  "idx_bill_open_balance",
  "Discharge_dischargeAt_idx",
  "AuditLog_createdAt_idx",
] as const;

const REQUIRED_PAYMENT_IDEMPOTENCY_INDEXES = [
  "Payment_billId_idempotencyKey_key",
] as const;

const REQUIRED_BATCH1_INDEXES = [
  "AuditLog_seq_key",
  "AuditExport_createdAt_idx",
  "AuditExport_actorUserId_createdAt_idx",
  "AuditExport_lastSeq_idx",
] as const;

const REQUIRED_CHECK_CONSTRAINTS = [
  "BillItem_quantity_positive",
  "BillItem_unit_price_nonneg",
  "BillItem_total_matches",
  "Bill_subtotal_nonneg",
  "Bill_discount_bounds",
  "Bill_tax_rate_bounds",
  "Bill_tax_nonneg",
  "Bill_grand_total_formula",
  "Bill_amount_paid_bounds",
  "Bill_balance_formula",
  "Payment_amount_positive",
  "Payment_idempotency_key_len",
  "Payment_request_hash_present",
  "Discharge_override_reason_required",
] as const;

const REQUIRED_SEQUENCES = [
  "AuditLog_seq_seq",
  ...Array.from({ length: 10 }, (_, i) => `uhid_${2026 + i}_seq`),
  ...Array.from({ length: 10 }, (_, i) => `bill_${2026 + i}_seq`),
] as const;

const REQUIRED_FUNCTIONS = ["next_uhid_seq", "next_bill_seq"] as const;

async function main() {
  const [indexes, checks, triggers, fks, triggerFns, seqHelpers, sequences] = await Promise.all([
    prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT "indexname"
      FROM pg_indexes
      WHERE schemaname = 'public'
    `,
    prisma.$queryRaw<Array<{ conname: string }>>`
      SELECT "conname"
      FROM pg_constraint
      WHERE contype = 'c'
    `,
    prisma.$queryRaw<Array<{ tgname: string; relname: string }>>`
      SELECT t.tgname, c.relname
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      WHERE NOT t.tgisinternal
    `,
    prisma.$queryRaw<Array<{ conname: string; confdeltype: string }>>`
      SELECT conname, confdeltype::text AS confdeltype
      FROM pg_constraint
      WHERE conname IN (
        'AuditLog_actorUserId_fkey',
        'Consultation_authoredByUserId_fkey',
        'AuditExport_actorUserId_fkey'
      )
    `,
    prisma.$queryRaw<Array<{ prosrc: string }>>`
      SELECT p.prosrc
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'prevent_audit_log_mutation'
    `,
    prisma.$queryRaw<Array<{ proname: string; prosecdef: boolean; proconfig: string[] | null }>>`
      SELECT p.proname::text AS proname, p.prosecdef, p.proconfig
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname IN ('next_uhid_seq', 'next_bill_seq')
    `,
    prisma.$queryRaw<Array<{ sequencename: string }>>`
      SELECT sequencename::text AS sequencename
      FROM pg_sequences
      WHERE schemaname = 'public'
    `,
  ]);

  const indexSet = new Set(indexes.map((r) => r.indexname));
  const checkSet = new Set(checks.map((r) => r.conname));
  const triggerSet = new Set(triggers.map((r) => `${r.relname}:${r.tgname}`));
  const fkMap = new Map(fks.map((r) => [r.conname, r.confdeltype]));
  const seqSet = new Set(sequences.map((r) => r.sequencename));

  for (const seq of REQUIRED_SEQUENCES) {
    if (!seqSet.has(seq)) {
      throw new Error(`MISSING POSTGRES SEQUENCE: ${seq}`);
    }
  }

  if (!triggerFns.length || !triggerFns[0].prosrc.includes("pg_has_role")) {
    throw new Error("AuditLog trigger function missing owner role verification (pg_has_role)");
  }

  const helperMap = new Map(seqHelpers.map((r) => [r.proname, r]));
  for (const fnName of REQUIRED_FUNCTIONS) {
    const fn = helperMap.get(fnName);
    if (!fn) {
      throw new Error(`MISSING POSTGRES FUNCTION: ${fnName}`);
    }
    if (!fn.prosecdef) {
      throw new Error(`Sequence helper ${fnName} must be SECURITY DEFINER`);
    }
    const hasPinnedPath = (fn.proconfig ?? []).some((c) => c.startsWith("search_path=public"));
    if (!hasPinnedPath) {
      throw new Error(`Sequence helper ${fnName} missing pinned search_path`);
    }
  }

  for (const idx of [
    ...REQUIRED_PARTIAL_INDEXES,
    ...REQUIRED_E1_INDEXES,
    ...REQUIRED_GATE3_INDEXES,
    ...REQUIRED_PAYMENT_IDEMPOTENCY_INDEXES,
    ...REQUIRED_BATCH1_INDEXES,
  ]) {
    if (!indexSet.has(idx)) {
      throw new Error(`MISSING POSTGRES INDEX: ${idx}`);
    }
  }

  for (const con of REQUIRED_CHECK_CONSTRAINTS) {
    if (!checkSet.has(con)) {
      throw new Error(`MISSING POSTGRES CHECK CONSTRAINT: ${con}`);
    }
  }

  if (!triggerSet.has("AuditLog:trg_audit_log_immutable")) {
    throw new Error("MISSING POSTGRES TRIGGER: AuditLog:trg_audit_log_immutable");
  }

  if (fkMap.get("AuditLog_actorUserId_fkey") !== "n") {
    throw new Error(
      `AuditLog_actorUserId_fkey expected ON DELETE SET NULL ('n'), got '${fkMap.get("AuditLog_actorUserId_fkey") ?? "missing"}'`
    );
  }
  if (fkMap.get("Consultation_authoredByUserId_fkey") !== "n") {
    throw new Error(
      `Consultation_authoredByUserId_fkey expected ON DELETE SET NULL ('n'), got '${fkMap.get("Consultation_authoredByUserId_fkey") ?? "missing"}'`
    );
  }
  if (fkMap.get("AuditExport_actorUserId_fkey") !== "r") {
    throw new Error(
      `AuditExport_actorUserId_fkey expected ON DELETE RESTRICT ('r'), got '${fkMap.get("AuditExport_actorUserId_fkey") ?? "missing"}'`
    );
  }

  console.log(
    `PG_OBJECTS OK: ${REQUIRED_PARTIAL_INDEXES.length} partial unique indexes, ${REQUIRED_E1_INDEXES.length} security/identity indexes, ${REQUIRED_GATE3_INDEXES.length} Gate 3 performance indexes, ${REQUIRED_PAYMENT_IDEMPOTENCY_INDEXES.length} payment idempotency unique index, ${REQUIRED_CHECK_CONSTRAINTS.length} CHECK constraints, ${REQUIRED_SEQUENCES.length} sequences, ${REQUIRED_FUNCTIONS.length} SECURITY DEFINER helpers, AuditLog immutability trigger, and nullable ON DELETE SET NULL FKs verified.`
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
