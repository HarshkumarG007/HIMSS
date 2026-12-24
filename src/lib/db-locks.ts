import type { Prisma } from "@/generated/prisma/client";

type RawQueryClient = Prisma.TransactionClient & {
  $queryRaw?: (
    strings: TemplateStringsArray,
    ...values: unknown[]
  ) => Promise<unknown>;
};

function getRawClient(tx: Prisma.TransactionClient): RawQueryClient | null {
  const candidate = tx as RawQueryClient;
  return typeof candidate.$queryRaw === "function" ? candidate : null;
}

/**
 * Global Lock Hierarchy across HIS transactional workflows (deadlock prevention):
 *   - Inpatient & financial   : Bill -> Admission -> Bed -> Patient (FOR SHARE on discharge)
 *   - Patient merge guard     : Patient (FOR SHARE) on writers; sorted Patient IDs (FOR UPDATE) on merge/unmerge
 *   - Guest booking domain    : OtpChallenge (FOR UPDATE) -> guest_cap advisory -> SlotInstance -> patient_identity advisory -> Patient (FOR SHARE) -> QueueSession -> Appointment -> QueueToken
 *   - Patient identity domain : pg_advisory_xact_lock(patient_identity) -> Patient
 *   - OPD queue & token domain: SlotInstance -> WaitlistEntry (when applicable) -> QueueSession -> Appointment -> QueueToken -> Patient (FOR SHARE)
 *   - Clinical consultation   : QueueSession -> Appointment -> QueueToken (if queued; else Appointment) -> Patient (FOR SHARE) -> Consultation
 *   - Inpatient & financial   : Bill -> Admission -> Bed (createAdmission acquires Bed NOWAIT before inserting new Admission/Bill rows)
 *   - Admin governance domain : Active ADMIN User rows (ORDER BY id ASC FOR UPDATE)
 */
export async function lockBillForUpdate(
  tx: Prisma.TransactionClient,
  billId: string
): Promise<void> {
  const client = getRawClient(tx);
  if (!client) return;
  await client.$queryRaw!`SELECT "id" FROM "Bill" WHERE "id" = ${billId} FOR UPDATE`;
}

export async function lockBillByAdmissionForUpdate(
  tx: Prisma.TransactionClient,
  admissionId: string
): Promise<void> {
  const client = getRawClient(tx);
  if (!client) return;
  await client.$queryRaw!`SELECT "id" FROM "Bill" WHERE "admissionId" = ${admissionId} FOR UPDATE`;
}

export async function lockAdmissionForUpdate(
  tx: Prisma.TransactionClient,
  admissionId: string
): Promise<void> {
  const client = getRawClient(tx);
  if (!client) return;
  await client.$queryRaw!`SELECT "id" FROM "Admission" WHERE "id" = ${admissionId} FOR UPDATE`;
}

export async function lockBedForUpdate(
  tx: Prisma.TransactionClient,
  bedId: string
): Promise<void> {
  const client = getRawClient(tx);
  if (!client) return;
  await client.$queryRaw!`SELECT "id" FROM "Bed" WHERE "id" = ${bedId} FOR UPDATE`;
}

export async function lockAppointmentForUpdate(
  tx: Prisma.TransactionClient,
  appointmentId: string
): Promise<void> {
  const client = getRawClient(tx);
  if (!client) return;
  await client.$queryRaw!`SELECT "id" FROM "Appointment" WHERE "id" = ${appointmentId} FOR UPDATE`;
}

export async function lockPatientForUpdate(
  tx: Prisma.TransactionClient,
  patientId: string
): Promise<void> {
  const client = getRawClient(tx);
  if (!client) return;
  await client.$queryRaw!`SELECT "id" FROM "Patient" WHERE "id" = ${patientId} FOR UPDATE`;
}

/**
 * Row-level FOR SHARE lock on a tenant-scoped Patient row so concurrent merge/unmerge
 * (FOR UPDATE) strictly serializes against booking, token issuance, clinical charting,
 * waitlist enrollment, admissions, and billing writes.
 */
export async function lockPatientForShare(
  tx: Prisma.TransactionClient,
  tenant: { organizationId: string; facilityId: string },
  patientId: string
): Promise<void> {
  const client = getRawClient(tx);
  if (!client) return;
  await client.$queryRaw!`
    SELECT "id" FROM "Patient"
    WHERE "id" = ${patientId}
      AND "organizationId" = ${tenant.organizationId}
      AND "facilityId" = ${tenant.facilityId}
    FOR SHARE
  `;
}

export async function lockSlotInstanceForUpdate(
  tx: Prisma.TransactionClient,
  slotId: string
): Promise<void> {
  const client = getRawClient(tx);
  if (!client) return;
  await client.$queryRaw!`SELECT "id" FROM "SlotInstance" WHERE "id" = ${slotId} FOR UPDATE`;
}

export async function lockQueueSessionForUpdate(
  tx: Prisma.TransactionClient,
  queueSessionId: string
): Promise<void> {
  const client = getRawClient(tx);
  if (!client) return;
  await client.$queryRaw!`SELECT "id" FROM "QueueSession" WHERE "id" = ${queueSessionId} FOR UPDATE`;
}

export async function lockQueueTokenForUpdate(
  tx: Prisma.TransactionClient,
  tokenId: string
): Promise<void> {
  const client = getRawClient(tx);
  if (!client) return;
  await client.$queryRaw!`SELECT "id" FROM "QueueToken" WHERE "id" = ${tokenId} FOR UPDATE`;
}

/**
 * Serializes patient registration/updates strictly for the same canonical (tenant, name, phone)
 * without globally locking other patients, blocking distinct family members sharing a phone,
 * or introducing cross-tenant lock-key contention (E-L11).
 */
export async function lockPatientIdentity(
  tx: Prisma.TransactionClient,
  canonicalName: string,
  canonicalPhone: string,
  tenant?: { organizationId: string; facilityId: string }
): Promise<void> {
  const client = getRawClient(tx);
  if (!client) return;
  const lockKey = tenant
    ? `patient_identity:${tenant.organizationId}:${tenant.facilityId}:${canonicalName}:${canonicalPhone}`
    : `patient_identity:${canonicalName}:${canonicalPhone}`;
  await client.$queryRaw!`
    SELECT 1 AS locked
    FROM (SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))) AS _advisory_lock
  `;
}

/**
 * Locks active ADMIN accounts deterministically (sorted id ASC) before disabling/demoting
 * any Admin so concurrent requests cannot eliminate the last active administrator.
 */
export async function lockActiveAdminsForUpdate(
  tx: Prisma.TransactionClient
): Promise<void> {
  const client = getRawClient(tx);
  if (!client) return;
  await client.$queryRaw!`
    SELECT "id" FROM "User"
    WHERE "role" = 'ADMIN' AND "active" = true
    ORDER BY "id" ASC
    FOR UPDATE
  `;
}

/**
 * Locks active ADMIN FacilityMembership rows for the active tenant deterministically
 * (sorted id ASC) so concurrent demotions/deactivations of facility admins whose global
 * User.role is non-ADMIN cannot leave a facility with zero active administrators.
 */
export async function lockActiveFacilityAdminsForUpdate(
  tx: Prisma.TransactionClient,
  tenant: { organizationId: string; facilityId: string }
): Promise<void> {
  const client = getRawClient(tx);
  if (!client) return;
  await client.$queryRaw!`
    SELECT "id" FROM "FacilityMembership"
    WHERE "organizationId" = ${tenant.organizationId}
      AND "facilityId" = ${tenant.facilityId}
      AND "role" = 'ADMIN'
      AND "active" = true
    ORDER BY "id" ASC
    FOR UPDATE
  `;
}

/**
 * Attempts a non-blocking NOWAIT row lock on a Bed so concurrent admission bursts
 * fail fast cleanly instead of queuing until interactive transaction timeout.
 */
export async function lockBedNowait(
  tx: Prisma.TransactionClient,
  bedId: string
): Promise<boolean> {
  const client = getRawClient(tx);
  if (!client) return true;
  try {
    await client.$queryRaw!`SELECT "id" FROM "Bed" WHERE "id" = ${bedId} FOR UPDATE NOWAIT`;
    return true;
  } catch (err) {
    const code =
      (err as { code?: string; meta?: { code?: string } })?.meta?.code ??
      (err as { code?: string })?.code;
    const msg = err instanceof Error ? err.message : "";
    if (
      code === "55P03" ||
      msg.includes("55P03") ||
      msg.toLowerCase().includes("could not obtain lock")
    ) {
      return false;
    }
    throw err;
  }
}
