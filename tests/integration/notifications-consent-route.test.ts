import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { forbidden, unauthorized } from "@/lib/errors";
import type { AuthenticatedUser } from "@/lib/rbac";

const mockRequirePermission = vi.hoisted(() => vi.fn());
const mockGetStatus = vi.hoisted(() => vi.fn());
const mockRecordConsent = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({
  requirePermission: mockRequirePermission,
}));

vi.mock("@/services/notification-consent-service", () => ({
  getNotificationConsentStatusForPatient: mockGetStatus,
  recordNotificationConsent: mockRecordConsent,
}));

import { GET, POST } from "@/app/api/notifications/consent/route";

const receptionActor: AuthenticatedUser = {
  id: "usr_rec_1",
  name: "Reception Desk",
  email: "rec@hims.test",
  role: "RECEPTION",
  active: true,
  organizationId: "org_a",
  facilityId: "fac_a",
};

function postReq(body: unknown) {
  return new NextRequest("http://localhost:3000/api/notifications/consent", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Batch E2.2 — /api/notifications/consent API Regression Coverage (E-H09)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequirePermission.mockResolvedValue(receptionActor);
    mockGetStatus.mockResolvedValue({
      patientId: "pat_1",
      recipientMasked: "***3210",
      SMS: { optedIn: true, consentSource: "RECEPTION_OPT_IN", optedInAt: "2026-12-19T00:00:00.000Z", optedOutAt: null },
      WHATSAPP: { optedIn: false, consentSource: null, optedInAt: null, optedOutAt: null },
    });
    mockRecordConsent.mockResolvedValue({
      id: "nc_1",
      channel: "SMS",
      optedIn: true,
      consentSource: "RECEPTION_OPT_IN",
      optedInAt: new Date("2026-12-19T00:00:00.000Z"),
      optedOutAt: null,
    });
  });

  it("enforces patients:write authorization (401 unauth, 403 DOCTOR) and tenant context on GET/POST", async () => {
    mockRequirePermission.mockRejectedValueOnce(unauthorized());
    expect((await GET(new NextRequest("http://localhost:3000/api/notifications/consent?patientId=pat_1"))).status).toBe(401);

    mockRequirePermission.mockRejectedValueOnce(forbidden());
    expect((await POST(postReq({ phone: "9876543210", channel: "SMS", optedIn: true }))).status).toBe(403);

    expect(mockGetStatus).not.toHaveBeenCalled();
    expect(mockRecordConsent).not.toHaveBeenCalled();
  });

  it("GET looks up strictly by patientId in caller tenant context and rejects missing/raw-phone queries", async () => {
    const resOk = await GET(
      new NextRequest("http://localhost:3000/api/notifications/consent?patientId=pat_1")
    );
    expect(resOk.status).toBe(200);
    expect(mockGetStatus).toHaveBeenCalledWith(
      { organizationId: "org_a", facilityId: "fac_a", departmentId: null, userId: "usr_rec_1" },
      "pat_1"
    );
    expect(await resOk.text()).not.toContain("9876543210");

    expect(
      (await GET(new NextRequest("http://localhost:3000/api/notifications/consent?phone=9876543210"))).status
    ).toBe(400);
    expect(
      (await GET(new NextRequest("http://localhost:3000/api/notifications/consent?patientId=bad/id"))).status
    ).toBe(400);
  });

  it("POST accepts canonical 10-digit Indian mobile + allowlisted consentSource and echoes no raw phone", async () => {
    const res = await POST(
      postReq({
        phone: "9876543210",
        channel: "SMS",
        optedIn: true,
        consentSource: "PAPER_FORM_VERIFIED",
      })
    );
    expect(res.status).toBe(200);
    const bodyText = await res.text();
    expect(bodyText).not.toContain("9876543210");
    expect(mockRecordConsent).toHaveBeenCalledWith(
      { organizationId: "org_a", facilityId: "fac_a", departmentId: null, userId: "usr_rec_1" },
      {
        phone: "9876543210",
        channel: "SMS",
        optedIn: true,
        consentSource: "PAPER_FORM_VERIFIED",
        actorUserId: "usr_rec_1",
      }
    );

    const resDefault = await POST(postReq({ phone: "6000000000", channel: "WHATSAPP", optedIn: false }));
    expect(resDefault.status).toBe(200);
    expect(mockRecordConsent).toHaveBeenLastCalledWith(
      { organizationId: "org_a", facilityId: "fac_a", departmentId: null, userId: "usr_rec_1" },
      expect.objectContaining({ consentSource: "RECEPTION_OPT_OUT" })
    );
  });

  it("POST rejects formatted/non-canonical phone numbers, unallowlisted consentSource, and unknown extra fields without echoing submitted values", async () => {
    const rejectedPayloads = [
      { phone: "987-654-3210", channel: "SMS", optedIn: true },
      { phone: "987 654 3210", channel: "SMS", optedIn: true },
      { phone: "+919876543210", channel: "SMS", optedIn: true },
      { phone: "09876543210", channel: "SMS", optedIn: true },
      { phone: " 9876543210 ", channel: "SMS", optedIn: true },
      { phone: "5876543210", channel: "SMS", optedIn: true },
      { phone: "9876543210", channel: "SMS", optedIn: true, consentSource: "987-654-3210" },
      { phone: "9876543210", channel: "SMS", optedIn: true, consentSource: "Desk call 987 654 3210" },
      { phone: "9876543210", channel: "SMS", optedIn: true, consentSource: "CUSTOM_SOURCE" },
      { phone: "9876543210", channel: "SMS", optedIn: true, extraField: "nope" },
    ];
    for (const payload of rejectedPayloads) {
      const res = await POST(postReq(payload));
      expect(res.status).toBe(400);
      const txt = await res.text();
      expect(txt).not.toContain("987-654-3210");
      expect(txt).not.toContain("987 654 3210");
      expect(txt).not.toContain("+919876543210");
      expect(txt).not.toContain("CUSTOM_SOURCE");
    }
    expect(mockRecordConsent).not.toHaveBeenCalled();
  });
});
