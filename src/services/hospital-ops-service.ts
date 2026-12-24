import { randomUUID } from "node:crypto";
import type { BloodComponent, BloodGroup } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { conflict, notFound, unprocessable } from "@/lib/errors";
import { getIstYear } from "@/lib/ist";

/**
 * Deterministic RBC / Whole-Blood ABO+Rh compatibility matrix (donor -> recipient).
 * Final cross-match ALWAYS requires licensed blood-bank verification.
 */
const RBC_COMPATIBLE_DONORS: Record<BloodGroup, readonly BloodGroup[]> = {
  O_NEG: ["O_NEG"],
  O_POS: ["O_NEG", "O_POS"],
  A_NEG: ["O_NEG", "A_NEG"],
  A_POS: ["O_NEG", "O_POS", "A_NEG", "A_POS"],
  B_NEG: ["O_NEG", "B_NEG"],
  B_POS: ["O_NEG", "O_POS", "B_NEG", "B_POS"],
  AB_NEG: ["O_NEG", "A_NEG", "B_NEG", "AB_NEG"],
  AB_POS: ["O_NEG", "O_POS", "A_NEG", "A_POS", "B_NEG", "B_POS", "AB_NEG", "AB_POS"],
};

export function isRbcBloodCompatible(donor: BloodGroup, recipient: BloodGroup): boolean {
  return RBC_COMPATIBLE_DONORS[recipient].includes(donor);
}

export async function listOtBookings(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "admissions:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.otBooking.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      include: {
        patient: { select: { uhid: true, fullName: true } },
        surgeon: { select: { name: true, speciality: true } },
      },
      orderBy: [{ scheduledStart: "asc" }],
      take: 100,
    })
  );
}

export async function createOtBooking(
  input: {
    otRoom: string;
    patientId: string;
    surgeonId: string;
    procedureName: string;
    scheduledStart: string;
    scheduledEnd: string;
    whoChecklistPassed: boolean;
    notes?: string;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "wards:manage");
  const tenant = requireTenantContext(verified);
  const start = new Date(input.scheduledStart);
  const end = new Date(input.scheduledEnd);
  if (end.getTime() <= start.getTime()) {
    throw unprocessable("scheduledEnd must be after scheduledStart", "INVALID_OT_WINDOW");
  }

  return withTenantTransaction(tenant, async (tx) => {
    const overlap = await tx.otBooking.findFirst({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        otRoom: input.otRoom,
        status: { in: ["SCHEDULED", "IN_PROGRESS"] },
        scheduledStart: { lt: end },
        scheduledEnd: { gt: start },
      },
      select: { id: true },
    });
    if (overlap) {
      throw conflict(`OT room ${input.otRoom} is already booked during that window`, "OT_ROOM_CONFLICT");
    }

    const booking = await tx.otBooking.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        otRoom: input.otRoom,
        patientId: input.patientId,
        surgeonId: input.surgeonId,
        procedureName: input.procedureName,
        scheduledStart: start,
        scheduledEnd: end,
        whoChecklistPassed: input.whoChecklistPassed,
        notes: input.notes || null,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "OT_BOOKING_CREATED",
        entityType: "OtBooking",
        entityId: booking.id,
        details: { otRoom: booking.otRoom, procedureName: booking.procedureName, whoChecklistPassed: booking.whoChecklistPassed },
      },
    });
    return booking;
  });
}

export async function listBloodUnits(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "wards:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.bloodUnit.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      include: { reservedForPatient: { select: { uhid: true, fullName: true } } },
      orderBy: [{ expiryDate: "asc" }],
      take: 200,
    })
  );
}

export async function createBloodUnit(
  input: { bagNumber: string; bloodGroup: BloodGroup; component: BloodComponent; expiryDate: string },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "wards:manage");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const dup = await tx.bloodUnit.findFirst({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId, bagNumber: input.bagNumber },
      select: { id: true },
    });
    if (dup) throw conflict(`Blood bag ${input.bagNumber} already exists`, "BAG_EXISTS");

    const unit = await tx.bloodUnit.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        bagNumber: input.bagNumber,
        bloodGroup: input.bloodGroup,
        component: input.component,
        expiryDate: new Date(input.expiryDate),
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "BLOOD_UNIT_ADDED",
        entityType: "BloodUnit",
        entityId: unit.id,
        details: { bagNumber: unit.bagNumber, bloodGroup: unit.bloodGroup, component: unit.component },
      },
    });
    return unit;
  });
}

export async function issueBloodUnit(
  unitId: string,
  input: { patientId: string; recipientBloodGroup: BloodGroup },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "wards:manage");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const unit = await tx.bloodUnit.findFirst({
      where: { id: unitId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
    });
    if (!unit) throw notFound("Blood unit not found");
    if (unit.status !== "AVAILABLE" && unit.status !== "RESERVED") {
      throw conflict(`Blood unit ${unit.bagNumber} is ${unit.status} and cannot be issued`, "BLOOD_UNIT_UNAVAILABLE");
    }
    if (unit.expiryDate.getTime() < Date.now()) {
      throw conflict(`Blood unit ${unit.bagNumber} is expired`, "BLOOD_UNIT_EXPIRED");
    }
    if (!isRbcBloodCompatible(unit.bloodGroup, input.recipientBloodGroup)) {
      throw conflict(
        `ABO/Rh incompatibility: donor ${unit.bloodGroup} cannot be issued to recipient ${input.recipientBloodGroup}`,
        "BLOOD_GROUP_INCOMPATIBLE"
      );
    }

    const updated = await tx.bloodUnit.update({
      where: { id: unit.id },
      data: { status: "ISSUED", reservedForPatientId: input.patientId, issuedAt: new Date() },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "BLOOD_UNIT_ISSUED",
        entityType: "BloodUnit",
        entityId: unit.id,
        details: { bagNumber: unit.bagNumber, donorGroup: unit.bloodGroup, recipientGroup: input.recipientBloodGroup },
      },
    });
    return updated;
  });
}

export async function listAmbulanceData(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "wards:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, async (tx) => {
    const [units, dispatches] = await Promise.all([
      tx.ambulanceUnit.findMany({
        where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
        orderBy: [{ vehicleNumber: "asc" }],
      }),
      tx.ambulanceDispatch.findMany({
        where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
        include: { ambulance: { select: { vehicleNumber: true } }, patient: { select: { uhid: true, fullName: true } } },
        orderBy: [{ dispatchedAt: "desc" }],
        take: 50,
      }),
    ]);
    return { units, dispatches };
  });
}

export async function createAmbulanceUnit(
  input: { vehicleNumber: string; driverName: string; contactPhone: string },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "wards:manage");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const unit = await tx.ambulanceUnit.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        vehicleNumber: input.vehicleNumber.toUpperCase(),
        driverName: input.driverName,
        contactPhone: input.contactPhone,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "AMBULANCE_ADDED",
        entityType: "AmbulanceUnit",
        entityId: unit.id,
        details: { vehicleNumber: unit.vehicleNumber },
      },
    });
    return unit;
  });
}

export async function dispatchAmbulance(
  input: { ambulanceId: string; patientId?: string; destination: string; reason: string },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "wards:manage");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const amb = await tx.ambulanceUnit.findFirst({
      where: { id: input.ambulanceId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
    });
    if (!amb) throw notFound("Ambulance unit not found");
    if (amb.status !== "AVAILABLE") {
      throw conflict(`Ambulance ${amb.vehicleNumber} is currently ${amb.status}`, "AMBULANCE_UNAVAILABLE");
    }
    const dispatch = await tx.ambulanceDispatch.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        dispatchNumber: `AMB-${getIstYear(new Date())}-${randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`,
        ambulanceId: amb.id,
        patientId: input.patientId || null,
        destination: input.destination,
        reason: input.reason,
      },
    });
    await tx.ambulanceUnit.update({ where: { id: amb.id }, data: { status: "DISPATCHED" } });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "AMBULANCE_DISPATCHED",
        entityType: "AmbulanceDispatch",
        entityId: dispatch.id,
        details: { dispatchNumber: dispatch.dispatchNumber, vehicleNumber: amb.vehicleNumber, destination: dispatch.destination },
      },
    });
    return dispatch;
  });
}
