#!/usr/bin/env python3
"""
HospitalOS — DEMO: Playwright E2E Smoke, Responsive (375/768/1280), CSP,
DEMO Watermark, Print Specimen, and RBAC Verification for Slices 6–17.

Covers:
  - 15 dashboard routes: /pharmacy, /lab, /billing/masters, /telemedicine,
    /operations, /operations/observability, /clinical/extended, /field-drafts,
    /privacy-requests, /ai-studio, /follow-ups, /continuity, /affordability,
    /ecosystem, /portal
  - All 5 /print/* routes with exact specimen stamps:
    /print/bills/[id], /print/consents/[id], /print/consultations/[id],
    /print/discharges/[id], /print/lab/[id]
  - Unauthenticated redirect protection, RECEPTION 403 API & print denials.
"""

import os
import re
import sys
import time
from playwright.sync_api import Page, sync_playwright

BASE_URL = os.environ.get("BASE_URL", "http://127.0.0.1:3100").rstrip("/")
DEMO_ADMIN_PASSWORD = os.environ.get("DEMO_ADMIN_PASSWORD", "")
DEMO_RECEPTION_PASSWORD = os.environ.get("DEMO_RECEPTION_PASSWORD", "")
DEMO_DOCTOR_PASSWORD = os.environ.get("DEMO_DOCTOR_PASSWORD", "")
CLIENT_IP = os.environ.get("BROWSER_E2E_CLIENT_IP", "127.0.0.1").strip()
TIMEOUT_MS = 20_000

ADMIN_ROUTES = [
    "/pharmacy",
    "/lab",
    "/billing/masters",
    "/telemedicine",
    "/operations",
    "/operations/observability",
    "/clinical/extended",
    "/privacy-requests",
    "/ai-studio",
    "/follow-ups",
    "/affordability",
    "/ecosystem",
    "/portal",
]

DOCTOR_ROUTES = [
    "/continuity",
    "/field-drafts",
    "/clinical/extended",
    "/ai-studio",
]

PRINT_STAMPS = {
    "BILL": "DEMONSTRATION COPY — NOT A VALID TAX INVOICE",
    "CARE_CONSENT": "DEMONSTRATION COPY — NOT A LEGAL CONSENT FORM",
    "CONSULTATION": "DEMONSTRATION COPY — NOT A VALID PRESCRIPTION",
    "DISCHARGE": "DEMONSTRATION COPY — NOT A DISCHARGE ORDER",
    "LAB_REPORT": "DEMONSTRATION COPY — NOT A DIAGNOSTIC REPORT",
}

VIEWPORTS = [
    (1280, 800),
    (768, 1024),
    (375, 812),
]


def log(msg: str) -> None:
    print(f"[slices6-17-e2e] {msg}", flush=True)


def assert_true(cond: bool, msg: str) -> None:
    if not cond:
        raise AssertionError(msg)


def wait_settled(page: Page) -> None:
    page.wait_for_load_state("domcontentloaded")
    page.wait_for_function(
        "() => document.querySelectorAll('[aria-busy=\"true\"]').length === 0",
        timeout=TIMEOUT_MS,
    )
    page.wait_for_timeout(150)


def sign_in(page: Page, email: str, password: str) -> None:
    assert_true(bool(password), f"Missing password env var for {email}")
    page.goto(f"{BASE_URL}/login", wait_until="domcontentloaded")
    page.locator("#email").fill(email)
    page.locator("#password").fill(password)
    ack = page.locator("#login-demo-ack")
    if not ack.is_checked():
        ack.check()
    page.get_by_role("button", name="Sign In").click()
    page.wait_for_url(re.compile(r".*/dashboard$"), timeout=TIMEOUT_MS)
    wait_settled(page)


def sign_out(page: Page) -> None:
    page.get_by_role("button", name="Sign Out").click()
    page.wait_for_url(re.compile(r".*/login.*"), timeout=TIMEOUT_MS)
    wait_settled(page)


def check_dashboard_route(page: Page, route: str, overflow_failures: list[str] | None = None) -> None:
    for width, height in VIEWPORTS:
        page.set_viewport_size({"width": width, "height": height})
        if width == 1280:
            log(f"  checking {route}")
            resp = page.goto(f"{BASE_URL}{route}", wait_until="domcontentloaded")
            assert_true(resp is not None and resp.status == 200, f"[{route}] expected 200, got {resp.status if resp else None}")
            assert_true(
                "REALITY-FIRST-DEMO" in (resp.headers.get("x-prototype-mode") or ""),
                f"[{route}] missing X-Prototype-Mode header",
            )
            wait_settled(page)
            has_main = page.locator("main#main-content").count() == 1
            h1_count = page.locator("h1").count()
            assert_true(has_main, f"[{route}] missing <main id='main-content'>")
            assert_true(h1_count == 1, f"[{route}] expected 1 <h1>, got {h1_count}")
            assert_true(
                page.locator(".reality-watermark-screen").count() == 1,
                f"[{route}] missing .reality-watermark-screen",
            )
            assert_true(
                page.locator(".reality-ribbon").count() == 1,
                f"[{route}] missing .reality-ribbon",
            )
            body_text = page.locator("main#main-content").inner_text()
            assert_true(
                "access denied" not in body_text.lower(),
                f"[{route}] unexpectedly rendered Access Denied",
            )

        overflow = page.evaluate(
            "() => document.documentElement.scrollWidth - window.innerWidth"
        )
        if overflow > 1:
            msg = f"[{route} @ {width}px] horizontal overflow +{overflow}px"
            if overflow_failures is not None:
                overflow_failures.append(msg)
            else:
                raise AssertionError(msg)


def check_print_route(page: Page, route: str, expected_stamp: str) -> None:
    for width, height in ((1280, 800), (375, 812)):
        page.set_viewport_size({"width": width, "height": height})
        if width == 1280:
            log(f"  checking {route}")
            resp = page.goto(f"{BASE_URL}{route}", wait_until="domcontentloaded")
            assert_true(resp is not None and resp.status == 200, f"[{route}] expected 200")
            wait_settled(page)
            stamp_count = page.locator("aside.print-specimen-stamp").count()
            assert_true(stamp_count >= 1, f"[{route}] missing .print-specimen-stamp")
            text = page.locator("body").inner_text()
            assert_true(
                expected_stamp in text,
                f"[{route}] missing specimen stamp {expected_stamp!r}",
            )
        overflow = page.evaluate(
            "() => document.documentElement.scrollWidth - window.innerWidth"
        )
        assert_true(overflow <= 1, f"[{route} @ {width}px] horizontal overflow +{overflow}px")


def api_headers() -> dict[str, str]:
    return {
        "Origin": BASE_URL,
        "x-real-ip": CLIENT_IP,
        "Content-Type": "application/json",
    }


def extract_first_id(payload: object, key: str | None = None) -> str | None:
    if not isinstance(payload, dict):
        return None
    data = payload.get("data")
    if isinstance(data, list):
        return data[0].get("id") if data and isinstance(data[0], dict) else None
    if isinstance(data, dict):
        if key and isinstance(data.get(key), list) and data[key]:
            return data[key][0].get("id")
        if isinstance(data.get("id"), str):
            return data["id"]
    return None


def run() -> None:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(
            viewport={"width": 1280, "height": 800},
            extra_http_headers={"x-real-ip": CLIENT_IP} if CLIENT_IP else None,
        )
        page = context.new_page()
        page.set_default_timeout(TIMEOUT_MS)
        page.add_init_script(
            """() => {
              window.__cspViolations = [];
              document.addEventListener('securitypolicyviolation', (e) => {
                window.__cspViolations.push(e.violatedDirective + ':' + (e.blockedURI || e.sourceFile || 'inline'));
              });
            }"""
        )

        console_errors: list[str] = []
        page_errors: list[str] = []
        server_5xx: list[str] = []
        page.on(
            "console",
            lambda msg: console_errors.append(msg.text)
            if msg.type == "error"
            and "403" not in msg.text
            and "401" not in msg.text
            and "404" not in msg.text
            and "status of 403" not in msg.text
            and "status of 404" not in msg.text
            else None,
        )
        page.on("pageerror", lambda err: page_errors.append(str(err)))
        page.on(
            "response",
            lambda res: server_5xx.append(f"{res.status} {res.url}") if res.status >= 500 else None,
        )

        try:
            # 1. Unauthenticated redirect check on all 15 dashboard routes + /print/*
            log("1. Checking unauthenticated redirects across 15 dashboard routes & /print/*...")
            for route in sorted(set(ADMIN_ROUTES + DOCTOR_ROUTES + ["/print/bills/unauth-check"])):
                page.goto(f"{BASE_URL}{route}", wait_until="domcontentloaded")
                assert_true(
                    "/login" in page.url,
                    f"Unauthenticated access to {route} did not redirect to /login (url={page.url})",
                )

            # 1b. Public /shared-record viewer smoke & fail-closed no-store redemption check
            log("1b. Checking public /shared-record viewer & fail-closed POST /api/public/shared-records/redeem...")
            for width, height in VIEWPORTS:
                page.set_viewport_size({"width": width, "height": height})
                if width == 1280:
                    sresp = page.goto(f"{BASE_URL}/shared-record", wait_until="domcontentloaded")
                    assert_true(sresp is not None and sresp.status == 200, "Expected 200 for /shared-record")
                    wait_settled(page)
                    assert_true(page.locator("h1").count() == 1, "Expected 1 <h1> on /shared-record")
                ov = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
                assert_true(ov <= 1, f"[/shared-record @ {width}px] horizontal overflow +{ov}px")
            bad_redeem = context.request.post(
                f"{BASE_URL}/api/public/shared-records/redeem",
                headers=api_headers(),
                data={"token": "shg_invalid_nonexistent_token_value"},
            )
            assert_true(bad_redeem.status == 404, f"Expected 404 for bogus share token, got {bad_redeem.status}")
            assert_true(
                "no-store" in (bad_redeem.headers.get("cache-control") or ""),
                "Missing Cache-Control: no-store on shared-record redeem response",
            )
            assert_true(
                (bad_redeem.headers.get("referrer-policy") or "") == "no-referrer",
                "Missing Referrer-Policy: no-referrer on shared-record redeem response",
            )

            # 1c. Platform Control Plane & Owner-Only Pitch Showcase locked-state check
            log("1c. Checking locked /platform-admin & /platform-admin/showcase across viewports...")
            for p_route in ["/platform-admin", "/platform-admin/showcase"]:
                for width, height in VIEWPORTS:
                    page.set_viewport_size({"width": width, "height": height})
                    presp = page.goto(f"{BASE_URL}{p_route}", wait_until="domcontentloaded")
                    assert_true(presp is not None and presp.status == 200, f"Expected 200 for {p_route}")
                    assert_true(
                        "no-store" in (presp.headers.get("cache-control") or ""),
                        f"Missing no-store header on {p_route}",
                    )
                    assert_true(
                        (presp.headers.get("referrer-policy") or "") == "no-referrer",
                        f"Missing no-referrer header on {p_route}",
                    )
                    assert_true(
                        "noindex" in (presp.headers.get("x-robots-tag") or ""),
                        f"Missing noindex header on {p_route}",
                    )
                    wait_settled(page)
                    ov = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
                    assert_true(ov <= 1, f"[{p_route} @ {width}px] horizontal overflow +{ov}px")
            sc_get = context.request.get(f"{BASE_URL}/api/platform/showcase", headers=api_headers())
            assert_true(sc_get.status == 401, f"Expected 401 for unauth /api/platform/showcase, got {sc_get.status}")
            sc_post = context.request.post(
                f"{BASE_URL}/api/platform/showcase/emar",
                headers=api_headers(),
                data={},
            )
            assert_true(sc_post.status == 401, f"Expected 401 for unauth /api/platform/showcase/emar, got {sc_post.status}")

            # 2. ADMIN sweep across 13 routes + seed synthetic LabTest & CareConsent fixtures
            log("2. Signing in as ADMIN and sweeping 13 routes across 375/768/1280px...")
            sign_in(page, "admin@hims.demo", DEMO_ADMIN_PASSWORD)
            overflow_failures: list[str] = []
            for route in ADMIN_ROUTES:
                check_dashboard_route(page, route, overflow_failures)

            # Resolve existing IDs from prior verify_browser_e2e.py run
            patients_res = context.request.get(f"{BASE_URL}/api/patients?limit=5", headers=api_headers())
            assert_true(patients_res.status == 200, f"GET /api/patients failed: {patients_res.status}")
            patient_id = extract_first_id(patients_res.json(), "patients")
            assert_true(bool(patient_id), "Expected at least one synthetic patient in DB")

            bills_res = context.request.get(f"{BASE_URL}/api/bills?limit=5", headers=api_headers())
            bill_id = extract_first_id(bills_res.json(), "bills")
            assert_true(bool(bill_id), "Expected at least one synthetic bill in DB")

            consults_res = context.request.get(f"{BASE_URL}/api/consultations?limit=5", headers=api_headers())
            consultation_id = extract_first_id(consults_res.json(), "consultations")
            assert_true(bool(consultation_id), "Expected at least one synthetic consultation in DB")

            discharges_res = context.request.get(f"{BASE_URL}/api/discharges?limit=5", headers=api_headers())
            discharge_id = extract_first_id(discharges_res.json(), "discharges")
            assert_true(bool(discharge_id), "Expected at least one synthetic discharge in DB")

            services_res = context.request.get(f"{BASE_URL}/api/hic/services", headers=api_headers())
            service_id = extract_first_id(services_res.json(), "services")
            assert_true(bool(service_id), "Expected initialized HIC services from verify_browser_e2e.py")

            # Ensure 1 synthetic CareConsent exists
            consent_post = context.request.post(
                f"{BASE_URL}/api/hic/consents",
                headers=api_headers(),
                data={
                    "patientId": patient_id,
                    "careServiceId": service_id,
                    "version": "v1.0",
                    "language": "EN",
                    "consentGiven": True,
                    "consentText": "Synthetic demonstration consent record created solely by automated Playwright verification.",
                },
            )
            assert_true(consent_post.status in (200, 201), f"POST /api/hic/consents failed: {consent_post.status} {consent_post.text()}")
            consent_data = consent_post.json().get("data", {})
            consent_id = (consent_data.get("consent") or {}).get("id") or consent_data.get("id")
            assert_true(bool(consent_id), f"Missing consent ID in {consent_post.json()}")

            # Ensure 1 synthetic LabTest exists (ADMIN has lab:manage)
            suffix = str(int(time.time()))[-5:]
            test_post = context.request.post(
                f"{BASE_URL}/api/lab/tests",
                headers=api_headers(),
                data={
                    "code": f"PWCBC{suffix}",
                    "loincCode": "58410-2",
                    "name": "Synthetic CBC Panel",
                    "sampleType": "EDTA Whole Blood",
                    "referenceRangeText": "12.0 - 16.0 g/dL",
                    "unit": "g/dL",
                    "numericLow": 12.0,
                    "numericHigh": 16.0,
                    "criticalLow": 7.0,
                    "criticalHigh": 20.0,
                    "pricePaise": 35000,
                    "tatTargetMinutes": 180,
                },
            )
            assert_true(test_post.status == 201, f"POST /api/lab/tests failed: {test_post.status} {test_post.text()}")
            test_id = extract_first_id(test_post.json())
            assert_true(bool(test_id), "Missing lab test ID")

            # 3. DOCTOR sweep (/continuity, /field-drafts, /clinical/extended, /ai-studio) + create LabOrder
            log("3. Signing in as DOCTOR and sweeping clinical routes + creating LabOrder...")
            sign_out(page)
            sign_in(page, "dr.sharma@hims.demo", DEMO_DOCTOR_PASSWORD)
            for route in DOCTOR_ROUTES:
                check_dashboard_route(page, route, overflow_failures)

            doc_patients_res = context.request.get(f"{BASE_URL}/api/patients?limit=5", headers=api_headers())
            doc_patient_id = extract_first_id(doc_patients_res.json(), "patients") or patient_id
            order_post = context.request.post(
                f"{BASE_URL}/api/lab/orders",
                headers=api_headers(),
                data={
                    "patientId": doc_patient_id,
                    "testId": test_id,
                    "priority": "ROUTINE",
                    "clinicalNotes": "Synthetic Playwright print specimen order",
                },
            )
            assert_true(order_post.status == 201, f"POST /api/lab/orders failed: {order_post.status} {order_post.text()}")
            lab_order_id = extract_first_id(order_post.json())
            assert_true(bool(lab_order_id), f"Missing lab order ID in {order_post.json()}")

            # 4. ADMIN records synthetic LabResult & checks ALL 5 /print/* routes
            log("4. Recording synthetic LabResult & verifying all 5 /print/* specimen stamps...")
            sign_out(page)
            sign_in(page, "admin@hims.demo", DEMO_ADMIN_PASSWORD)
            res_post = context.request.post(
                f"{BASE_URL}/api/lab/orders/{lab_order_id}/results",
                headers=api_headers(),
                data={
                    "numericValue": 13.8,
                    "textValue": "13.8",
                    "unit": "g/dL",
                },
            )
            assert_true(res_post.status == 201, f"POST lab result failed: {res_post.status} {res_post.text()}")

            check_print_route(page, f"/print/bills/{bill_id}", PRINT_STAMPS["BILL"])
            check_print_route(page, f"/print/consents/{consent_id}", PRINT_STAMPS["CARE_CONSENT"])
            check_print_route(page, f"/print/consultations/{consultation_id}", PRINT_STAMPS["CONSULTATION"])
            check_print_route(page, f"/print/discharges/{discharge_id}", PRINT_STAMPS["DISCHARGE"])
            check_print_route(page, f"/print/lab/{lab_order_id}", PRINT_STAMPS["LAB_REPORT"])

            # 5. RECEPTION RBAC 403 checks (API & restricted print routes)
            log("5. Verifying RECEPTION 403 RBAC denials on APIs & print views...")
            page.goto(f"{BASE_URL}/dashboard", wait_until="domcontentloaded")
            wait_settled(page)
            sign_out(page)
            sign_in(page, "reception@hims.demo", DEMO_RECEPTION_PASSWORD)

            for denied_api in (
                "/api/privacy/requests",
                "/api/clinical-safety/incidents",
                "/api/pharmacy/catalog",
                "/api/lab/orders",
                "/api/ops/organ-referrals",
            ):
                r = context.request.get(f"{BASE_URL}{denied_api}", headers=api_headers())
                assert_true(r.status == 403, f"Expected 403 for RECEPTION on {denied_api}, got {r.status}")

            for denied_print in (f"/print/consultations/{consultation_id}", f"/print/lab/{lab_order_id}"):
                page.goto(f"{BASE_URL}{denied_print}", wait_until="domcontentloaded")
                wait_settled(page)
                body = page.locator("body").inner_text().lower()
                assert_true(
                    "cannot print" in body or "access denied" in body or "restricted" in body,
                    f"Expected print access denial for RECEPTION on {denied_print}",
                )

            csp_violations = page.evaluate("() => window.__cspViolations || []")
            assert_true(len(overflow_failures) == 0, f"Horizontal overflow detected: {overflow_failures}")
            assert_true(len(csp_violations) == 0, f"CSP violations detected: {csp_violations}")
            assert_true(len(server_5xx) == 0, f"Unexpected 5xx responses: {server_5xx}")
            assert_true(len(page_errors) == 0, f"Uncaught page errors: {page_errors}")
            assert_true(len(console_errors) == 0, f"Unexpected console errors: {console_errors}")

            log("PASS: All 15 Slices 6-17 routes, 5 /print/* specimen views, 375/768/1280px, CSP, watermarks & RBAC denials verified.")
        finally:
            context.close()
            browser.close()


if __name__ == "__main__":
    try:
        run()
    except Exception as exc:
        msg = str(exc).replace("\n", " | ")
        print(f"::error title=slices6-17-e2e::{msg}", flush=True)
        print(f"[slices6-17-e2e] FAILED: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
