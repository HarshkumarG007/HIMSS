import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedUser } from "@/lib/rbac";

const { mockTx, withTenantReadMock, withTenantTransactionMock } = vi.hoisted(() => {
  const mockTx = {
    $queryRaw: vi.fn(),
    waitlistEntry: {
      count: vi.fn(async () => 0),
      findFirst: vi.fn(),
      findFirstOrThrow: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    slotInstance: {
      update: vi.fn(),
    },
    queueSession: {
      createMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
    },
    appointment: {
      findUnique: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    patient: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    patientAllergy: {
      findMany: vi.fn(),
    },
    prescriptionItem: {
      findMany: vi.fn(),
    },
    consultation: {
      create: vi.fn(),
    },
    kioskDevice: {
      update: vi.fn(),
    },
    queueToken: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    queueEvent: {
      create: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
  };

  return {
    mockTx,
    withTenantReadMock: vi.fn(async (_tenant: unknown, cb: (tx: typeof mockTx) => Promise<unknown>) =>
      cb(mockTx)
    ),
    withTenantTransactionMock: vi.fn(
      async (_tenant: unknown, cb: (tx: typeof mockTx) => Promise<unknown>) => cb(mockTx)
    ),
  };
});

vi.mock("@/lib/prisma", () => ({
  prisma: mockTx,
  withTenantRead: withTenantReadMock,
  withTenantTransaction: withTenantTransactionMock,
}));

import { acceptWaitlistOffer } from "@/services/waitlist-service";
import { saveConsultation } from "@/services/consultation-service";

const receptionActor: AuthenticatedUser = {
  id: "u_rec_1",
  name: "Reception",
  email: "rec@hims.test",
  role: "RECEPTION",
  active: true,
  organizationId: "org_1",
  facilityId: "fac_1",
};

const doctorActor: AuthenticatedUser = {
  id: "u_doc_1",
  name: "Dr. One",
  email: "doc@hims.test",
  role: "DOCTOR",
  active: true,
  doctorId: "doc_1",
  organizationId: "org_1",
  facilityId: "fac_1",
};

describe("Phase 17.3-A — Single-Tx Atomicity & Queue Sync Unit Verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("acceptWaitlistOffer executes in exactly ONE withTenantTransaction and aborts atomically on finalize failure", async () => {
    const futureExpiry = new Date(Date.now() + 20 * 60_000);
    const offeredEntry = {
      id: "wl_1",
      organizationId: "org_1",
      facilityId: "fac_1",
      patientId: "pat_1",
      visitType: "NEW" as const,
      status: "OFFERED" as const,
      offeredSlotId: "slot_1",
      offerExpiresAt: futureExpiry,
      acceptedAppointmentId: null,
    };

    mockTx.waitlistEntry.findFirst.mockResolvedValue(offeredEntry);
    mockTx.$queryRaw.mockImplementation(async (strings: TemplateStringsArray) => {
      const sql = strings.join("?");
      if (sql.includes('FROM "SlotInstance" s')) {
        return [
          {
            id: "slot_1",
            departmentId: "dep_1",
            doctorId: "doc_1",
            roomId: null,
            serviceDateLocal: "2026-12-20",
            timezone: "Asia/Kolkata",
            doctorActive: true,
            departmentCode: "GEN",
            departmentName: "General Medicine",
            startAt: new Date("2026-12-20T04:00:00.000Z"),
            endAt: new Date("2026-12-20T04:30:00.000Z"),
            status: "OPEN",
            effectiveCapacity: 2,
            onsiteQuota: 2,
            followupQuota: 0,
            remoteQuota: 0,
            onsiteBooked: 0,
            followupBooked: 0,
            remoteBooked: 0,
            sharedBooked: 0,
            releaseAt: new Date("2020-01-01T00:00:00.000Z"),
          },
        ];
      }
      if (sql.includes("CURRENT_TIMESTAMP AS db_now")) {
        return [{ db_now: new Date() }];
      }
      if (sql.includes('FROM "QueueSession"')) {
        return [{ id: "qs_1", status: "OPEN", tokenPrefix: "GEN", lastTokenSeq: 0 }];
      }
      return [{ id: "locked" }];
    });
    mockTx.appointment.findUnique.mockResolvedValue(null);
    mockTx.patient.findFirst.mockResolvedValue({ id: "pat_1", mergedIntoPatientId: null });
    mockTx.queueSession.createMany.mockResolvedValue({ count: 1 });
    mockTx.queueSession.findUniqueOrThrow.mockResolvedValue({ id: "qs_1" });
    mockTx.appointment.create.mockResolvedValue({ id: "appt_1" });
    mockTx.slotInstance.update.mockResolvedValue({ id: "slot_1" });
    mockTx.queueSession.update.mockResolvedValue({ id: "qs_1", version: 2 });
    mockTx.queueToken.create.mockResolvedValue({
      id: "qt_1",
      tokenDisplay: "GEN-001",
      status: "ISSUED",
    });
    mockTx.queueEvent.create.mockResolvedValue({ id: "qe_1" });
    mockTx.auditLog.create.mockResolvedValue({ id: "aud_1" });

    // Inject fault right after issueTokenForSlotInTx writes Appointment + QueueToken + SlotInstance!
    mockTx.waitlistEntry.updateMany.mockRejectedValueOnce(new Error("INJECTED_FINALIZE_FAULT"));

    await expect(acceptWaitlistOffer("wl_1", undefined, receptionActor)).rejects.toThrow(
      "INJECTED_FINALIZE_FAULT"
    );

    // Crucial proof: all writes happened inside the single withTenantTransaction (zero split tx commits!)
    expect(withTenantTransactionMock).toHaveBeenCalledTimes(1);
    expect(mockTx.appointment.create).toHaveBeenCalledTimes(1);
    expect(mockTx.queueToken.create).toHaveBeenCalledTimes(1);
  });

  it("saveConsultation propagates fault when queue-token sync fails inside the same transaction", async () => {
    mockTx.queueToken.findFirst.mockResolvedValueOnce({ id: "qt_1", queueSessionId: "qs_1" });
    mockTx.$queryRaw.mockResolvedValue([{ id: "locked" }]);
    mockTx.appointment.findUnique.mockResolvedValueOnce({
      id: "appt_1",
      patientId: "pat_1",
      doctorId: "doc_1",
      status: "CHECKED_IN",
      consultation: null,
    });
    mockTx.queueToken.findUnique.mockResolvedValueOnce({
      id: "qt_1",
      queueSessionId: "qs_1",
      status: "IN_CONSULTATION",
      consultStartedAt: new Date(Date.now() - 180_000),
    });
    mockTx.patient.findUnique.mockResolvedValueOnce({ id: "pat_1", mergedIntoPatientId: null });
    mockTx.patient.findMany.mockResolvedValueOnce([]);
    mockTx.patientAllergy.findMany.mockResolvedValueOnce([]);
    mockTx.appointment.updateMany.mockResolvedValueOnce({ count: 1 });
    mockTx.consultation.create.mockResolvedValueOnce({ id: "con_1", prescriptions: [] });
    mockTx.queueSession.findUniqueOrThrow.mockResolvedValueOnce({
      id: "qs_1",
      currentTokenId: "qt_1",
      avgConsultSeconds: 600,
    });
    mockTx.queueToken.update.mockRejectedValueOnce(new Error("INJECTED_QUEUE_SYNC_FAULT"));

    await expect(
      saveConsultation(
        {
          appointmentId: "appt_1",
          symptoms: "Fever",
          diagnosis: "Viral",
          notes: "Rest",
          advice: "Hydrate",
          prescriptions: [],
        },
        doctorActor
      )
    ).rejects.toThrow("INJECTED_QUEUE_SYNC_FAULT");

    expect(withTenantTransactionMock).toHaveBeenCalledTimes(1);
    expect(mockTx.consultation.create).toHaveBeenCalledTimes(1);
    expect(mockTx.auditLog.create).not.toHaveBeenCalled();
  });
});
