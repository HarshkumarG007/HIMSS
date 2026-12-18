/**
 * HIMSS Portal — Grafana k6 Reproducible Load & Contention Suite
 * Target ONLY isolated non-production servers (never https://himss-portal.vercel.app).
 *
 * Run with Grafana k6:
 *   k6 run -e BASE_URL=http://127.0.0.1:3199 tests/perf/himss-load.k6.js
 */
import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";

const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:3199").replace(/\/$/, "");

export const unexpectedFailureRate = new Rate("himss_unexpected_failures");
export const expected409Count = new Counter("himss_expected_409_contention");
export const readDuration = new Trend("himss_read_ms", true);
export const writeDuration = new Trend("himss_write_ms", true);

export const options = {
  scenarios: {
    stepped_hospital_workload: {
      executor: "ramping-vus",
      startVUs: 10,
      stages: [
        { duration: "15s", target: 10 },
        { duration: "20s", target: 25 },
        { duration: "20s", target: 50 },
        { duration: "20s", target: 100 },
        { duration: "10s", target: 0 },
      ],
      gracefulRampDown: "5s",
    },
    idempotent_payment_storm: {
      executor: "shared-iterations",
      vus: 50,
      iterations: 50,
      maxDuration: "30s",
      startTime: "90s",
      exec: "runIdempotentPaymentBurst",
    },
  },
  thresholds: {
    himss_unexpected_failures: ["rate<0.01"],
    http_req_duration: ["p(95)<2000"],
  },
};

export function setup() {
  const loginRes = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({
      email: __ENV.DEMO_RECEPTION_EMAIL || "reception@hims.demo",
      password: __ENV.DEMO_RECEPTION_PASSWORD || "Reception@1234",
    }),
    {
      headers: {
        "Content-Type": "application/json",
        Origin: BASE_URL,
      },
    }
  );
  check(loginRes, { "setup login 200": (r) => r.status === 200 });

  const hostCookie = loginRes.cookies["__Host-hims_session"]?.[0]?.value;
  const plainCookie = loginRes.cookies.hims_session?.[0]?.value;
  const cookieHeader = hostCookie
    ? `__Host-hims_session=${hostCookie}`
    : plainCookie
      ? `hims_session=${plainCookie}`
      : "";
  if (!cookieHeader) {
    throw new Error("Failed to obtain synthetic reception session cookie");
  }

  const headers = {
    Cookie: cookieHeader,
    "Content-Type": "application/json",
    Origin: BASE_URL,
  };

  const patRes = http.get(`${BASE_URL}/api/patients?limit=5`, { headers });
  const docsRes = http.get(`${BASE_URL}/api/doctors?active=true`, { headers });
  const pat = patRes.json("data.patients.0");
  const doc = docsRes.json("data.doctors.0");

  // Create one dedicated synthetic bill for the post-ramp 50-way Idempotency-Key storm
  const stormBillRes = http.post(
    `${BASE_URL}/api/bills`,
    JSON.stringify({
      patientId: pat.id,
      items: [
        {
          category: "PROCEDURE",
          description: "k6 Contention Probe Charge",
          quantity: 1,
          unitPricePaise: 500000,
        },
      ],
    }),
    { headers }
  );

  return {
    cookieHeader,
    doctorId: doc.id,
    department: doc.department,
    samplePatientId: pat.id,
    stormBillId: stormBillRes.json("data.bill.id"),
    stormKey: `k6_storm_${Date.now()}`,
  };
}

export default function himssWorkload(data) {
  const headers = {
    Cookie: data.cookieHeader,
    "Content-Type": "application/json",
    Origin: BASE_URL,
  };

  const roll = Math.random();
  if (roll < 0.45) {
    const r = http.get(`${BASE_URL}/api/patients?q=a&limit=20`, { headers });
    readDuration.add(r.timings.duration);
    unexpectedFailureRate.add(r.status >= 400);
    check(r, { "patients list 200": (res) => res.status === 200 });
  } else if (roll < 0.70) {
    const r = http.get(`${BASE_URL}/api/bills?limit=20`, { headers });
    readDuration.add(r.timings.duration);
    unexpectedFailureRate.add(r.status >= 400);
    check(r, { "bills list 200": (res) => res.status === 200 });
  } else if (roll < 0.85) {
    const uniq = `${__VU}_${__ITER}_${Date.now() % 100000}`;
    const phoneSuffix = String(Math.floor(10000000 + ((__VU * 97 + __ITER) % 89999999)));
    const r = http.post(
      `${BASE_URL}/api/patients`,
      JSON.stringify({
        fullName: `k6 Load Patient ${uniq}`,
        ageYears: 32,
        gender: "FEMALE",
        phone: `+91-98${phoneSuffix}`,
        address: "10 Benchmark Drive",
        emergencyContactName: "Emergency Demo",
        emergencyContactPhone: "+91-98000-00011",
      }),
      { headers }
    );
    writeDuration.add(r.timings.duration);
    unexpectedFailureRate.add(r.status >= 500 || (r.status >= 400 && r.status !== 409));
    if (r.status === 409) expected409Count.add(1);
    check(r, { "patient register 201/409": (res) => res.status === 201 || res.status === 409 });
  } else {
    const slotMs = Date.now() + 86_400_000 + (__VU * 10_000 + __ITER) * 60_000;
    const r = http.post(
      `${BASE_URL}/api/appointments`,
      JSON.stringify({
        patientId: data.samplePatientId,
        doctorId: data.doctorId,
        department: data.department,
        scheduledAt: new Date(slotMs).toISOString(),
        reason: "k6 Load Probe Slot",
      }),
      { headers }
    );
    writeDuration.add(r.timings.duration);
    unexpectedFailureRate.add(r.status >= 500 || (r.status >= 400 && r.status !== 409));
    if (r.status === 409) expected409Count.add(1);
  }

  sleep(0.05);
}

export function runIdempotentPaymentBurst(data) {
  const res = http.post(
    `${BASE_URL}/api/bills/${data.stormBillId}/payments`,
    JSON.stringify({
      amountPaise: 50000,
      mode: "UPI",
      reference: "K6-STORM-1",
    }),
    {
      headers: {
        Cookie: `hims_session=${data.cookie}`,
        "Content-Type": "application/json",
        Origin: BASE_URL,
        "Idempotency-Key": data.stormKey,
      },
    }
  );
  unexpectedFailureRate.add(res.status !== 201 && res.status !== 200);
  check(res, { "storm payment 201 or replay 200": (r) => r.status === 201 || r.status === 200 });
}
