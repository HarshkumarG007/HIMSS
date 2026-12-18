/**
 * Automated end-to-end verification script against a live running HIMS server + PostgreSQL DB.
 * Usage: BASE_URL=http://localhost:3000 npm run verify:e2e
 */
const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(/\/$/, "");

class CookieJar {
  private cookieHeader = "";

  updateFromResponse(res: Response) {
    const rawList =
      res.headers.getSetCookie?.() ??
      (res.headers.get("set-cookie") ? [res.headers.get("set-cookie")!] : []);
    for (const raw of rawList) {
      const pair = raw.split(";")[0]?.trim();
      if (
        pair &&
        (pair.startsWith("__Host-hims_session=") || pair.startsWith("hims_session="))
      ) {
        this.cookieHeader = pair;
      }
    }
  }

  get header(): string {
    return this.cookieHeader;
  }
}

async function req<T>(
  jar: CookieJar | null,
  method: string,
  path: string,
  body?: unknown
): Promise<{ status: number; json: { data?: T; error?: { code: string; message: string } } }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(jar && jar.header ? { Cookie: jar.header } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  if (jar) {
    jar.updateFromResponse(res);
  }

  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

async function main() {
  console.log(`Verifying HIMSS Portal live workflow at ${BASE_URL}...`);

  // 0. Health + Unauthenticated guard
  const health = await req(null, "GET", "/api/health");
  assert(health.status === 200, `Expected /api/health 200, got ${health.status}`);

  const unauth = await req(null, "GET", "/api/patients");
  assert(unauth.status === 401, `Expected unauthenticated /api/patients 401, got ${unauth.status}`);

  // Login Reception
  const recJar = new CookieJar();
  const recLogin = await req(recJar, "POST", "/api/auth/login", {
    email: process.env.DEMO_RECEPTION_EMAIL || "reception@hims.demo",
    password: process.env.DEMO_RECEPTION_PASSWORD || "Reception@1234",
  });
  assert(recLogin.status === 200, "Reception login failed");

  // RBAC check: Reception cannot hit Admin endpoints
  const recUsers = await req(recJar, "GET", "/api/users");
  assert(recUsers.status === 403, `Expected Reception GET /api/users 403, got ${recUsers.status}`);

  // Step 1: Register patient
  const uniqueSuffix = Date.now();
  const patRes = await req<{ patient: { id: string; uhid: string } }>(
    recJar,
    "POST",
    "/api/patients",
    {
      fullName: `E2E Patient ${uniqueSuffix}`,
      ageYears: 39,
      gender: "FEMALE",
      phone: `+91-98${String(uniqueSuffix).slice(-8)}`,
      address: "100 Test Avenue, Bengaluru",
      emergencyContactName: "Test Guardian",
      emergencyContactPhone: "+91-98000-00099",
    }
  );
  assert(patRes.status === 201 && patRes.json.data?.patient.uhid, "Step 1 failed");
  const patient = patRes.json.data.patient;
  console.log(`Step 1 OK: Registered ${patient.uhid}`);

  // Step 2: Book appointment + test duplicate slot prevention
  const docsRes = await req<{ doctors: Array<{ id: string; email: string; department: string }> }>(
    recJar,
    "GET",
    "/api/doctors?active=true"
  );
  assert(docsRes.status === 200 && docsRes.json.data?.doctors.length, "No active doctors");
  const drSharma =
    docsRes.json.data.doctors.find((d) => d.email === "dr.sharma@hims.demo") ||
    docsRes.json.data.doctors[0];

  const slotIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const apptRes = await req<{ appointment: { id: string } }>(
    recJar,
    "POST",
    "/api/appointments",
    {
      patientId: patient.id,
      doctorId: drSharma.id,
      department: drSharma.department,
      scheduledAt: slotIso,
      reason: "E2E automated consultation test",
    }
  );
  assert(apptRes.status === 201 && apptRes.json.data?.appointment.id, "Step 2 booking failed");
  const appointmentId = apptRes.json.data.appointment.id;

  const dupAppt = await req(recJar, "POST", "/api/appointments", {
    patientId: patient.id,
    doctorId: drSharma.id,
    department: drSharma.department,
    scheduledAt: slotIso,
    reason: "Duplicate slot test",
  });
  assert(dupAppt.status === 409, `Expected duplicate slot 409, got ${dupAppt.status}`);
  console.log("Step 2 OK: Appointment booked & duplicate slot blocked (409)");

  // Step 3: Doctor login + Consultation
  const docJar = new CookieJar();
  const docLogin = await req(docJar, "POST", "/api/auth/login", {
    email: process.env.DEMO_DOCTOR_EMAIL || "dr.sharma@hims.demo",
    password: process.env.DEMO_DOCTOR_PASSWORD || "Doctor@1234",
  });
  assert(docLogin.status === 200, "Doctor login failed");

  const consultRes = await req(docJar, "POST", "/api/consultations", {
    appointmentId,
    symptoms: "Fever & chills",
    diagnosis: "Acute Viral Fever (Synthetic)",
    notes: "Needs 24h observation",
    advice: "Oral hydration",
    prescriptions: [
      { medicineName: "Paracetamol", dosage: "650mg", frequency: "1-0-1", duration: "3 days" },
    ],
  });
  assert(consultRes.status === 201, `Step 3 consultation failed (${consultRes.status})`);

  // Verify completed consultation is locked against overwrite (409)
  const lockedConsultRes = await req(docJar, "POST", "/api/consultations", {
    appointmentId,
    symptoms: "Tamper attempt",
    diagnosis: "Changed diagnosis",
    notes: "Attempted post-completion overwrite",
    advice: "None",
    prescriptions: [],
  });
  assert(
    lockedConsultRes.status === 409,
    `Expected completed consultation lock 409, got ${lockedConsultRes.status}`
  );
  console.log("Step 3 OK: Consultation saved, completed & locked (409 on overwrite)");

  // Step 4 & 5: IPD Admission, Auto-Created Bill & Bed Allocation
  const wardsRes = await req<{
    wards: Array<{
      id: string;
      beds: Array<{ id: string; bedNumber: string; status: string; dailyRatePaise: number }>;
    }>;
  }>(recJar, "GET", "/api/wards");
  const availBed = wardsRes.json.data?.wards
    .flatMap((w) => w.beds)
    .find((b) => b.status === "AVAILABLE");
  assert(availBed, "No AVAILABLE bed found for E2E test");

  // Verify Reception cannot manually mutate bed status (ADMIN only)
  const recBedPatch = await req(recJar, "PATCH", `/api/beds/${availBed.id}`, {
    status: "MAINTENANCE",
  });
  assert(
    recBedPatch.status === 403,
    `Expected Reception PATCH /api/beds 403, got ${recBedPatch.status}`
  );

  const admRes = await req<{
    admission: {
      id: string;
      bill: { id: string; billNumber: string; taxRateBps: number };
    };
  }>(recJar, "POST", "/api/admissions", {
    patientId: patient.id,
    attendingDoctorId: drSharma.id,
    bedId: availBed.id,
    department: drSharma.department,
    reason: "Inpatient observation",
  });
  assert(
    admRes.status === 201 &&
      admRes.json.data?.admission.id &&
      admRes.json.data?.admission.bill?.id,
    `Step 4/5 admission failed (${admRes.status}): ${JSON.stringify(admRes.json)}`
  );
  const admissionId = admRes.json.data.admission.id;
  const autoBill = admRes.json.data.admission.bill;

  // Attempt allocating the same occupied bed again -> 409
  const dupBedRes = await req(recJar, "POST", "/api/admissions", {
    patientId: patient.id,
    attendingDoctorId: drSharma.id,
    bedId: availBed.id,
    department: drSharma.department,
    reason: "Should fail",
  });
  assert(dupBedRes.status === 409, `Expected occupied bed 409, got ${dupBedRes.status}`);
  console.log(`Steps 4 & 5 OK: Admitted to ${availBed.bedNumber} (OCCUPIED & locked) with auto-bill ${autoBill.billNumber}`);

  // Step 6: Billing (duplicate bill rejected -> itemized additions on auto-created bill)
  const dupBillRes = await req(recJar, "POST", "/api/bills", {
    patientId: patient.id,
    admissionId,
    items: [],
  });
  assert(
    dupBillRes.status === 409,
    `Expected duplicate admission bill 409, got ${dupBillRes.status}`
  );

  const item1Res = await req(recJar, "POST", `/api/bills/${autoBill.id}/items`, {
    category: "ROOM_BED",
    description: `Bed ${availBed.bedNumber} (1 day)`,
    quantity: 1,
    unitPricePaise: availBed.dailyRatePaise,
  });
  assert(item1Res.status === 201, "Adding ROOM_BED item failed");

  const item2Res = await req<{
    bill: {
      id: string;
      subtotalPaise: number;
      taxRateBps: number;
      taxPaise: number;
      grandTotalPaise: number;
      balancePaise: number;
    };
  }>(recJar, "POST", `/api/bills/${autoBill.id}/items`, {
    category: "LABORATORY",
    description: "CBC Panel",
    quantity: 1,
    unitPricePaise: 50000,
  });
  assert(item2Res.status === 201 && item2Res.json.data?.bill.id, "Adding LAB item failed");
  const bill = item2Res.json.data.bill;
  const expectedSub = availBed.dailyRatePaise + 50000;
  const expectedTax = Math.floor((expectedSub * bill.taxRateBps + 5000) / 10000);
  assert(
    bill.subtotalPaise === expectedSub &&
      bill.taxPaise === expectedTax &&
      bill.grandTotalPaise === expectedSub + expectedTax,
    "Grand total/tax mismatch"
  );
  console.log("Step 6 OK: Itemized bill totals & tax verified");

  // Step 7: Discharge validation (blocked with dues -> non-cash ref validation -> settled -> discharged)
  const blockedDis = await req(recJar, "POST", "/api/discharges", {
    admissionId,
    diagnosis: "Recovered",
    summary: "Stable",
    advice: "Rest",
  });
  assert(blockedDis.status === 409, `Expected discharge dues block 409, got ${blockedDis.status}`);

  const missingRefPay = await req(recJar, "POST", `/api/bills/${bill.id}/payments`, {
    amountPaise: bill.grandTotalPaise,
    mode: "UPI",
  });
  assert(
    missingRefPay.status === 400,
    `Expected missing UPI reference 400, got ${missingRefPay.status}`
  );

  const payRes = await req<{ bill: { balancePaise: number; paymentStatus: string } }>(
    recJar,
    "POST",
    `/api/bills/${bill.id}/payments`,
    {
      amountPaise: bill.grandTotalPaise,
      mode: "UPI",
      reference: `E2E-UPI-${uniqueSuffix}`,
    }
  );
  assert(
    payRes.status === 201 &&
      payRes.json.data?.bill.balancePaise === 0 &&
      payRes.json.data?.bill.paymentStatus === "PAID",
    "Bill settlement failed"
  );

  const disRes = await req<{ admission: { status: string }; bed: { status: string } }>(
    recJar,
    "POST",
    "/api/discharges",
    {
      admissionId,
      diagnosis: "Resolved Viral Fever",
      summary: "Afebrile for 24h",
      advice: "Continue hydration",
      followUp: "Review after 5 days",
    }
  );
  assert(
    disRes.status === 201 &&
      disRes.json.data?.admission.status === "DISCHARGED" &&
      disRes.json.data?.bed.status === "AVAILABLE",
    "Step 7/8 discharge & bed release failed"
  );
  console.log(`Steps 7 & 8 OK: Discharged & bed ${availBed.bedNumber} released to AVAILABLE`);

  // Verify unified patient profile timeline + Reception clinical privacy redaction
  const profileRes = await req<{
    patient: {
      appointments: unknown[];
      consultations: Array<{ redacted?: boolean; diagnosis?: string }>;
      admissions: unknown[];
      bills: unknown[];
    };
  }>(recJar, "GET", `/api/patients/${patient.id}`);
  assert(
    profileRes.status === 200 &&
      profileRes.json.data?.patient.appointments.length === 1 &&
      profileRes.json.data?.patient.consultations.length === 1 &&
      profileRes.json.data?.patient.consultations[0]?.redacted === true &&
      profileRes.json.data?.patient.consultations[0]?.diagnosis === undefined &&
      profileRes.json.data?.patient.admissions.length === 1 &&
      profileRes.json.data?.patient.bills.length === 1,
    "Unified patient profile history or clinical redaction check failed"
  );

  // Additional Live DB Security & Audited Admin Override Checks
  const docForbiddenPat = await req(docJar, "POST", "/api/patients", {
    fullName: "Blocked Doctor Create",
    ageYears: 20,
    gender: "MALE",
    phone: "9999999999",
    address: "Test Addr",
    emergencyContactName: "Guard",
    emergencyContactPhone: "8888888888",
  });
  assert(
    docForbiddenPat.status === 403,
    `Expected Doctor POST /api/patients 403, got ${docForbiddenPat.status}`
  );

  // Admit again -> add charge to auto-created bill -> Reception override blocked (403) -> Admin override succeeds
  const adm2Res = await req<{
    admission: { id: string; bill: { id: string } };
  }>(recJar, "POST", "/api/admissions", {
    patientId: patient.id,
    attendingDoctorId: drSharma.id,
    bedId: availBed.id,
    department: drSharma.department,
    reason: "Admin override audit check",
  });
  assert(
    adm2Res.status === 201 &&
      adm2Res.json.data?.admission.id &&
      adm2Res.json.data?.admission.bill?.id,
    "Re-admission failed"
  );
  const adm2Id = adm2Res.json.data.admission.id;
  const adm2BillId = adm2Res.json.data.admission.bill.id;

  const bill2ItemRes = await req(recJar, "POST", `/api/bills/${adm2BillId}/items`, {
    category: "CONSULTATION",
    description: "Follow-up fee",
    quantity: 1,
    unitPricePaise: 50000,
  });
  assert(bill2ItemRes.status === 201, "Second bill item addition failed");

  const recOverrideAttempt = await req(recJar, "POST", "/api/discharges", {
    admissionId: adm2Id,
    diagnosis: "Stable",
    summary: "Requested override",
    advice: "Rest",
    allowPendingDuesOverride: true,
    overrideReason: "Unauthorized reception override attempt",
  });
  assert(
    recOverrideAttempt.status === 403,
    `Expected Reception override 403, got ${recOverrideAttempt.status}`
  );

  const adminJar = new CookieJar();
  const adminLogin = await req(adminJar, "POST", "/api/auth/login", {
    email: process.env.DEMO_ADMIN_EMAIL || "admin@hims.demo",
    password: process.env.DEMO_ADMIN_PASSWORD || "Admin@1234",
  });
  assert(adminLogin.status === 200, "Admin login failed");

  const adminOverrideDis = await req<{
    discharge: { id: string; adminOverrideUsed: boolean };
    bed: { status: string };
  }>(adminJar, "POST", "/api/discharges", {
    admissionId: adm2Id,
    diagnosis: "Stable for corporate billing",
    summary: "Cleared with Admin dues override",
    advice: "Follow up in 7 days",
    allowPendingDuesOverride: true,
    overrideReason: "Corporate TPA guarantee letter #E2E-2026",
  });
  assert(
    adminOverrideDis.status === 201 &&
      adminOverrideDis.json.data?.discharge.adminOverrideUsed === true &&
      adminOverrideDis.json.data?.bed.status === "AVAILABLE",
    "Admin override discharge failed"
  );

  const auditRes = await req<{
    logs: Array<{ action: string; entityId: string }>;
  }>(adminJar, "GET", "/api/audit-logs");
  assert(
    auditRes.status === 200 &&
      auditRes.json.data?.logs.some(
        (l) =>
          l.action === "DISCHARGE_DUES_OVERRIDE" &&
          l.entityId === adminOverrideDis.json.data?.discharge.id
      ),
    "Expected DISCHARGE_DUES_OVERRIDE entry in /api/audit-logs"
  );
  console.log("Security & Audited Admin Override OK: DISCHARGE_DUES_OVERRIDE logged & bed released");

  console.log("ALL 8 E2E WORKFLOW STEPS + SECURITY/OVERRIDE CHECKS PASSED SUCCESSFULLY.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
