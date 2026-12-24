#!/usr/bin/env python3
"""
HIMSS Portal — Automated Browser E2E, Responsive Layout & WCAG Verification Suite.

Exercises the built Next.js application in real Chromium using Playwright Sync API:
1. Unauthenticated redirect, login error alert, and keyboard focus check.
2. Responsive viewport checks (375x812, 768x1024, 1280x800), mobile drawer open/close,
   Zero horizontal overflow, SSR /api/auth/me roundtrip elimination check, and
   WCAG 2.2 AA-oriented DOM assertions (landmarks, accessible names, contrast ratios).
3. Full clinical & Increment 2 financial workflow:
   - Patient registration & UHID generation + search filter (RECEPTION)
   - OPD appointment booking (RECEPTION)
   - Assigned clinical consultation completion & locking + RBAC check (DOCTOR)
   - IPD bed allocation & admission (RECEPTION)
   - Itemized bill creation + Reception Issue-Refund UI hiding check (RECEPTION)
   - Unpaid discharge server-side block + ConfirmModal keyboard Escape + reopen (RECEPTION)
   - Full payment + 409 credit-balance item deletion guard (RECEPTION)
   - Admin Refund issuance (`payments:refund`, Idempotency-Key) + item removal (ADMIN)
   - Settled discharge + bed release + Patient JourneyRail + Browser WebCrypto Audit Export
4. Zero console errors, zero uncaught page errors, zero 5xx responses across the entire run.
"""

from __future__ import annotations

import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

from playwright.sync_api import Locator, Page, Response, sync_playwright

BASE_URL = os.environ.get("BASE_URL", "http://127.0.0.1:3100").rstrip("/")
DEMO_ADMIN_PASSWORD = os.environ.get("DEMO_ADMIN_PASSWORD", "")
DEMO_RECEPTION_PASSWORD = os.environ.get("DEMO_RECEPTION_PASSWORD", "")
DEMO_DOCTOR_PASSWORD = os.environ.get("DEMO_DOCTOR_PASSWORD", "")
IST_OFFSET = timezone(timedelta(hours=5, minutes=30))
TIMEOUT_MS = 20_000


def log(msg: str) -> None:
    print(f"[browser-e2e] {msg}", flush=True)


def assert_true(cond: bool, msg: str) -> None:
    if not cond:
        raise AssertionError(msg)


def parse_inr_to_paise(text: str) -> int:
    cleaned = re.sub(r"[^0-9.-]", "", text)
    if not cleaned:
        raise ValueError(f"Could not parse INR amount from {text!r}")
    return round(float(cleaned) * 100)


class TelemetryTracker:
    def __init__(self) -> None:
        self.console_errors: list[str] = []
        self.page_errors: list[str] = []
        self.server_errors: list[str] = []
        self.auth_me_calls: list[str] = []

    def attach(self, page: Page) -> None:
        def on_console(msg) -> None:
            if msg.type == "error":
                text = msg.text
                # Expected HTTP 4xx validation/block responses tested intentionally still emit browser resource logs;
                # only track unexpected uncaught runtime/console errors or 500s.
                if (
                    "status of 400" in text
                    or "status of 401" in text
                    or "status of 403" in text
                    or "status of 409" in text
                ):
                    return
                self.console_errors.append(f"[{page.url}] {text}")

        def on_pageerror(err) -> None:
            self.page_errors.append(f"[{page.url}] {err}")

        def on_response(res: Response) -> None:
            parsed = urlparse(res.url)
            if parsed.path == "/api/auth/me":
                self.auth_me_calls.append(f"{res.status} {res.url}")
            if res.status >= 500:
                self.server_errors.append(f"{res.status} {res.request.method} {parsed.path}")

        page.on("console", on_console)
        page.on("pageerror", on_pageerror)
        page.on("response", on_response)

    def assert_clean(self) -> None:
        assert_true(
            len(self.page_errors) == 0,
            f"Uncaught page errors observed: {self.page_errors}",
        )
        assert_true(
            len(self.console_errors) == 0,
            f"Console errors observed: {self.console_errors}",
        )
        assert_true(
            len(self.server_errors) == 0,
            f"HTTP 5xx responses observed: {self.server_errors}",
        )


def check_wcag_and_layout(page: Page, route_label: str, viewport_w: int, check_contrast: bool) -> None:
    report = page.evaluate(
        """({ checkContrast }) => {
          const overflow = document.documentElement.scrollWidth - window.innerWidth;
          const main = document.querySelector('main#main-content');
          const h1Count = document.querySelectorAll('h1').length;

          // Accessible name check for visible form fields & interactive buttons
          const missingLabels = [];
          const formControls = document.querySelectorAll('input, select, textarea');
          for (const el of formControls) {
            const style = window.getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden' || el.type === 'hidden') continue;
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            const hasLabel =
              (el.labels && el.labels.length > 0) ||
              Boolean(el.getAttribute('aria-label')?.trim()) ||
              Boolean(el.getAttribute('aria-labelledby')?.trim()) ||
              el.closest('label') !== null;
            if (!hasLabel) {
              missingLabels.push(el.tagName + '#' + (el.id || el.name || 'unnamed'));
            }
          }

          const unlabeledButtons = [];
          for (const btn of document.querySelectorAll('button, a[href]')) {
            const style = window.getComputedStyle(btn);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            const rect = btn.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            const text = (btn.innerText || '').trim();
            const aria = (btn.getAttribute('aria-label') || '').trim();
            const title = (btn.getAttribute('title') || '').trim();
            if (!text && !aria && !title) {
              unlabeledButtons.push(btn.tagName + ':' + (btn.getAttribute('href') || btn.className));
            }
          }

          const contrastFailures = [];
          if (checkContrast) {
            const colorCanvas = document.createElement('canvas');
            colorCanvas.width = 1;
            colorCanvas.height = 1;
            const colorCtx = colorCanvas.getContext('2d', { willReadFrequently: true });
            function parseRgba(str) {
              if (!str || str === 'transparent' || str === 'rgba(0, 0, 0, 0)') return null;
              colorCtx.clearRect(0, 0, 1, 1);
              colorCtx.fillStyle = 'rgba(0, 0, 0, 0)';
              colorCtx.fillStyle = str;
              colorCtx.fillRect(0, 0, 1, 1);
              const d = colorCtx.getImageData(0, 0, 1, 1).data;
              if (d[3] === 0) return null;
              return [d[0], d[1], d[2], d[3] / 255];
            }
            function blendOver(fg, bg) {
              const a = fg[3];
              return [
                fg[0] * a + bg[0] * (1 - a),
                fg[1] * a + bg[1] * (1 - a),
                fg[2] * a + bg[2] * (1 - a),
                1,
              ];
            }
            function effectiveBg(node) {
              const layers = [];
              let cur = node;
              while (cur && cur.nodeType === 1) {
                const bg = parseRgba(window.getComputedStyle(cur).backgroundColor);
                if (bg && bg[3] > 0) layers.push(bg);
                cur = cur.parentElement;
              }
              let color = [255, 255, 255, 1];
              for (let i = layers.length - 1; i >= 0; i--) {
                color = blendOver(layers[i], color);
              }
              return color;
            }
            function relLum(rgb) {
              const cs = rgb.slice(0, 3).map((v) => {
                const s = v / 255;
                return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
              });
              return 0.2126 * cs[0] + 0.7152 * cs[1] + 0.0722 * cs[2];
            }
            function contrastRatio(c1, c2) {
              const l1 = relLum(c1);
              const l2 = relLum(c2);
              return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
            }

            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            let node;
            while ((node = walker.nextNode())) {
              const txt = (node.nodeValue || '').trim();
              if (!txt || txt === '—' || txt === '•') continue;
              const el = node.parentElement;
              if (!el) continue;
              if (el.closest('[aria-hidden="true"], .sr-only, button:disabled, input:disabled, select:disabled')) continue;
              const style = window.getComputedStyle(el);
              if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
              if (style.position === 'absolute' && style.clip && style.clip !== 'auto') continue;
              const rect = el.getBoundingClientRect();
              if (rect.width === 0 || rect.height === 0) continue;
              const fg = parseRgba(style.color);
              if (!fg || fg[3] === 0) continue;
              const bg = effectiveBg(el);
              const compositedFg = fg[3] < 1 ? blendOver(fg, bg) : fg;
              const ratio = contrastRatio(compositedFg, bg);
              const fontSize = parseFloat(style.fontSize || '14');
              const fontWeight = parseInt(style.fontWeight || '400', 10);
              const isLarge = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
              const threshold = isLarge ? 3.0 : 4.5;
              if (ratio < threshold) {
                contrastFailures.push({
                  text: txt.slice(0, 40),
                  ratio: Number(ratio.toFixed(2)),
                  threshold,
                  fg: style.color,
                  bg: bg.slice(0, 3).map((x) => Math.round(x)).join(','),
                });
              }
            }
          }

          return {
            overflow,
            hasMain: Boolean(main),
            h1Count,
            missingLabels,
            unlabeledButtons,
            contrastFailures: contrastFailures.slice(0, 10),
          };
        }""",
        {"checkContrast": check_contrast},
    )

    assert_true(
        report["overflow"] <= 1,
        f"[{route_label} @ {viewport_w}px] Horizontal overflow detected: {report['overflow']}px",
    )
    assert_true(report["hasMain"], f"[{route_label} @ {viewport_w}px] Missing <main id='main-content'>")
    assert_true(report["h1Count"] == 1, f"[{route_label} @ {viewport_w}px] Expected 1 <h1>, saw {report['h1Count']}")
    assert_true(
        len(report["missingLabels"]) == 0,
        f"[{route_label} @ {viewport_w}px] Form controls missing accessible labels: {report['missingLabels']}",
    )
    assert_true(
        len(report["unlabeledButtons"]) == 0,
        f"[{route_label} @ {viewport_w}px] Buttons/links missing accessible text: {report['unlabeledButtons']}",
    )
    if check_contrast:
        assert_true(
            len(report["contrastFailures"]) == 0,
            f"[{route_label} @ {viewport_w}px] WCAG contrast failures: {report['contrastFailures']}",
        )


def check_ax_tree(context, page: Page, route_label: str, require_nav: bool) -> None:
    cdp = context.new_cdp_session(page)
    try:
        res = cdp.send("Accessibility.getFullAXTree")
    finally:
        cdp.detach()
    nodes = res.get("nodes", [])
    has_main = False
    has_nav = False
    has_h1 = False
    unnamed_interactive: list[str] = []
    interactive_roles = {"button", "link", "textbox", "combobox", "searchbox"}
    for n in nodes:
        if n.get("ignored"):
            continue
        role = (n.get("role") or {}).get("value", "")
        name = ((n.get("name") or {}).get("value") or "").strip()
        if role == "main":
            has_main = True
        elif role == "navigation":
            has_nav = True
        elif role == "heading":
            for prop in n.get("properties", []):
                if prop.get("name") == "level" and (prop.get("value") or {}).get("value") == 1:
                    has_h1 = True
        if role in interactive_roles and not name:
            unnamed_interactive.append(f"{role} (axId={n.get('nodeId')})")

    assert_true(has_main, f"[{route_label}] AXTree missing 'main' landmark")
    if require_nav:
        assert_true(has_nav, f"[{route_label}] AXTree missing 'navigation' landmark")
    assert_true(has_h1, f"[{route_label}] AXTree missing level-1 heading")
    assert_true(
        len(unnamed_interactive) == 0,
        f"[{route_label}] AXTree has unnamed interactive nodes: {unnamed_interactive[:10]}",
    )


def wait_settled(page: Page) -> None:
    page.wait_for_load_state("domcontentloaded")
    # Wait for loading skeletons to disappear if rendered
    page.wait_for_function(
        "() => document.querySelectorAll('[aria-busy=\"true\"]').length === 0",
        timeout=TIMEOUT_MS,
    )


def sign_in(page: Page, email: str, password: str) -> None:
    assert_true(bool(password), f"Missing demo password env var for {email}")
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


def select_option_matching(select: Locator, substring: str) -> str:
    value = select.evaluate(
        """(el, sub) => {
          const match = Array.from(el.options).find((o) => o.text.includes(sub) && o.value);
          return match ? match.value : '';
        }""",
        substring,
    )
    assert_true(bool(value), f"No <option> matching {substring!r} found")
    select.select_option(value)
    return value


def launch_browser(p):
    # Prefer standard Playwright Chromium on CI/Linux; fall back cleanly to installed Chrome on Windows if needed.
    try:
        return p.chromium.launch(headless=True)
    except Exception:
        chrome_candidates = [
            os.environ.get("PW_CHROME_PATH", ""),
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        ]
        for candidate in chrome_candidates:
            if candidate and os.path.exists(candidate):
                return p.chromium.launch(headless=True, executable_path=candidate)
        raise


def run_suite() -> None:
    run_id = datetime.now(IST_OFFSET).strftime("%H%M%S")
    phone_suffix = str(int(time.time()))[-6:]
    synthetic_name = f"[PW-E2E] Kavya Nair {run_id}"
    synthetic_phone = f"+91-9891{phone_suffix}"

    tracker = TelemetryTracker()

    with sync_playwright() as p:
        browser = launch_browser(p)
        client_ip = os.environ.get("BROWSER_E2E_CLIENT_IP", "").strip()
        extra_headers = {"x-real-ip": client_ip} if client_ip else None
        context = browser.new_context(
            viewport={"width": 1280, "height": 800},
            extra_http_headers=extra_headers,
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
        tracker.attach(page)

        try:
            # 1. Unauthenticated redirect, nonce CSP rotation, AXTree & login A11y + failed login alert + Tab focus
            log("1. Testing unauthenticated redirect, CSP nonce rotation, AXTree, login accessibility, and invalid credential alert...")
            r1 = page.goto(f"{BASE_URL}/login", wait_until="domcontentloaded")
            assert_true(r1 is not None, "Expected response for /login")
            csp1 = r1.headers.get("content-security-policy", "")
            assert_true("'strict-dynamic'" in csp1 and "'nonce-" in csp1, f"Expected nonce CSP on /login, got: {csp1!r}")
            assert_true("'unsafe-inline'" not in csp1, f"Unexpected 'unsafe-inline' in CSP: {csp1!r}")
            r2 = page.goto(f"{BASE_URL}/dashboard", wait_until="domcontentloaded")
            page.wait_for_url(re.compile(r".*/login\?next=%2Fdashboard"), timeout=TIMEOUT_MS)
            csp2 = r2.headers.get("content-security-policy", "") if r2 else ""
            assert_true(csp2 != csp1 and "'nonce-" in csp2, "Expected distinct per-request CSP nonces across HTML responses")
            wait_settled(page)
            check_wcag_and_layout(page, "/login", 1280, check_contrast=True)
            check_ax_tree(context, page, "/login", require_nav=False)
            csp_violations = page.evaluate("() => window.__cspViolations || []")
            assert_true(len(csp_violations) == 0, f"CSP violations on /login: {csp_violations}")

            # Verify keyboard Tab navigation on Login form
            page.locator("#email").focus()
            assert_true(
                page.evaluate("() => document.activeElement?.id === 'email'"),
                "Expected #email to hold keyboard focus",
            )
            page.keyboard.press("Tab")
            assert_true(
                page.evaluate("() => document.activeElement?.id === 'password'"),
                "Expected Tab to move focus from #email to #password",
            )

            # REALITY FIRST checks: unchecked clickwrap disables Sign In + public ledger routes render cleanly
            ack_box = page.locator("#login-demo-ack")
            assert_true(not ack_box.is_checked(), "Expected #login-demo-ack unchecked by default")
            assert_true(
                page.get_by_role("button", name="Sign In").is_disabled(),
                "Expected Sign In disabled before acknowledging demo notice",
            )
            assert_true(
                page.locator(".reality-watermark-screen").count() == 1,
                "Expected global screen watermark overlay",
            )
            assert_true(
                page.locator(".reality-ribbon").count() == 1,
                "Expected global Reality Ribbon",
            )

            # Wrong credentials -> alert banner
            page.locator("#email").fill("reception@hims.demo")
            page.locator("#password").fill("WrongPassword123!")
            ack_box.check()
            page.get_by_role("button", name="Sign In").click()
            alert = page.locator('[role="alert"]')
            alert.wait_for(state="visible", timeout=TIMEOUT_MS)

            # Verify public Reality First routes return 200 without login & no overflow
            for pub_route in ("/transparency", "/known-limitations", "/security", "/legal"):
                resp = page.goto(f"{BASE_URL}{pub_route}", wait_until="domcontentloaded")
                assert_true(resp is not None and resp.status == 200, f"Expected 200 for {pub_route}")
                assert_true(
                    "REALITY-FIRST-DEMO" in (resp.headers.get("x-prototype-mode") or ""),
                    f"Missing X-Prototype-Mode header on {pub_route}",
                )
                wait_settled(page)
                overflow = page.evaluate(
                    "() => document.documentElement.scrollWidth - window.innerWidth"
                )
                assert_true(overflow <= 1, f"{pub_route} overflowed desktop viewport: +{overflow}px")

            # 2. Reception login + Multi-Viewport Responsive + WCAG audit across routes
            log("2. Signing in as RECEPTION and running responsive (375/768/1280) + WCAG checks...")
            sign_in(page, "reception@hims.demo", DEMO_RECEPTION_PASSWORD)

            # Clear baseline auth/me counter if any prior checks touched it, then track dashboard routes
            tracker.auth_me_calls.clear()

            routes_to_audit = [
                "/dashboard",
                "/patients",
                "/appointments",
                "/admissions",
                "/wards",
                "/billing",
                "/discharges",
                "/reports",
            ]
            for route in routes_to_audit:
                page.set_viewport_size({"width": 1280, "height": 800})
                page.goto(f"{BASE_URL}{route}", wait_until="domcontentloaded")
                wait_settled(page)
                check_wcag_and_layout(page, route, 1280, check_contrast=True)
                if route == "/dashboard":
                    check_ax_tree(context, page, "/dashboard", require_nav=True)

                page.set_viewport_size({"width": 768, "height": 1024})
                check_wcag_and_layout(page, route, 768, check_contrast=False)

                page.set_viewport_size({"width": 375, "height": 812})
                check_wcag_and_layout(page, route, 375, check_contrast=False)

                if route == "/dashboard":
                    menu_btn = page.get_by_role("button", name="Open navigation menu")
                    menu_btn.wait_for(state="visible", timeout=TIMEOUT_MS)
                    menu_btn.click()
                    check_ax_tree(context, page, "/dashboard-mobile-drawer", require_nav=True)
                    close_btn = page.get_by_role("button", name="Close navigation menu")
                    close_btn.wait_for(state="visible", timeout=TIMEOUT_MS)
                    close_btn.click()

            assert_true(
                len(tracker.auth_me_calls) == 0,
                f"Expected SSR auth hydration with zero /api/auth/me client requests, saw: {tracker.auth_me_calls}",
            )

            page.set_viewport_size({"width": 1280, "height": 800})

            # 3A. Register synthetic patient + verify search filter
            log(f"3A. Registering synthetic patient {synthetic_name}...")
            page.goto(f"{BASE_URL}/patients", wait_until="domcontentloaded")
            wait_settled(page)
            page.get_by_role("button", name="Register Patient").click()
            page.locator("#patient-full-name").fill(synthetic_name)
            page.locator("#patient-age").fill("34")
            page.locator("#patient-gender").select_option("FEMALE")
            page.locator("#patient-phone").fill(synthetic_phone)
            page.locator("#patient-address").fill("14 Civil Lines, Varanasi")
            page.locator("#patient-emergency-name").fill("Rohan Nair")
            page.locator("#patient-emergency-phone").fill(f"+91-9892{phone_suffix}")
            page.get_by_role("button", name="Save & Generate UHID").click()

            status_banner = page.locator('[role="status"]').filter(has_text="HIMS-").first
            status_banner.wait_for(state="visible", timeout=TIMEOUT_MS)
            status_text = status_banner.inner_text()
            uhid_match = re.search(r"HIMS-\d{4}-\d+", status_text)
            assert_true(bool(uhid_match), f"UHID not found in status banner: {status_text!r}")
            uhid = uhid_match.group(0)

            search_input = page.get_by_label("Search patients by UHID, full name, or phone")
            search_input.fill(uhid)
            patient_link = page.locator(f'table a:has-text("{uhid}")').first
            patient_link.wait_for(state="visible", timeout=TIMEOUT_MS)
            patient_href = patient_link.get_attribute("href") or ""
            patient_id = patient_href.split("/")[-1]
            assert_true(bool(patient_id), f"Could not extract patientId from {patient_href!r}")
            log(f"    Created patient UHID={uhid} id={patient_id}")

            # 3B. Book OPD Appointment with Dr. Sharma for tomorrow
            log("3B. Booking OPD appointment for tomorrow...")
            page.goto(f"{BASE_URL}/appointments?patientId={patient_id}", wait_until="domcontentloaded")
            wait_settled(page)
            page.wait_for_function(
                "(pid) => document.querySelector('#appt-patient')?.value === pid",
                arg=patient_id,
                timeout=TIMEOUT_MS,
            )
            select_option_matching(page.locator("#appt-doctor"), "Sharma")

            tomorrow = (datetime.now(IST_OFFSET) + timedelta(days=1)).strftime("%Y-%m-%d")
            page.locator("#appt-slot-date").fill(tomorrow)
            slot_btn = page.locator("form button:not([disabled])").filter(
                has_text=re.compile(r"^\d{2}:\d{2}")
            ).first
            slot_btn.wait_for(state="visible", timeout=TIMEOUT_MS)
            slot_btn.click()
            page.locator("#appt-reason").fill("[PW-E2E] High fever & viral panel")
            page.get_by_role("button", name="Book Appointment").click()
            page.locator('[role="status"]').filter(
                has_text=re.compile(r"booked|appointment", re.I)
            ).first.wait_for(state="visible", timeout=TIMEOUT_MS)

            sign_out(page)

            # 3C. Doctor Consultation + RBAC verification
            log("3C. Signing in as DOCTOR (dr.sharma) and completing consultation...")
            sign_in(page, "dr.sharma@hims.demo", DEMO_DOCTOR_PASSWORD)
            assert_true(
                page.locator('nav a[href="/users"]').count() == 0
                and page.locator('nav a[href="/audit-logs"]').count() == 0,
                "Doctor navigation should not display Admin-only Users or Audit Logs links",
            )

            page.goto(f"{BASE_URL}/consultations", wait_until="domcontentloaded")
            wait_settled(page)
            appt_btn = page.locator("button", has_text=synthetic_name).first
            appt_btn.wait_for(state="visible", timeout=TIMEOUT_MS)
            appt_btn.click()
            # Wait for GET /api/appointments/{id} to complete and unlock the form before filling
            # (prevents Playwright from racing React's appointment-detail state reset).
            save_btn = page.get_by_role("button", name="Save Consultation & Complete Visit")
            save_btn.wait_for(state="visible", timeout=TIMEOUT_MS)
            page.wait_for_function(
                """(name) => {
                    const form = document.querySelector('form');
                    const h2 = form?.querySelector('h2')?.textContent || '';
                    const btn = [...(form?.querySelectorAll('button') || [])]
                        .find((b) => (b.textContent || '').includes('Save Consultation & Complete Visit'));
                    return Boolean(btn && !btn.disabled && h2.includes(name));
                }""",
                arg=synthetic_name,
                timeout=TIMEOUT_MS,
            )

            page.locator("#consult-symptoms").fill("[PW-E2E] Persistent fever 101F for 3 days")
            page.locator("#consult-diagnosis").fill("[PW-E2E] Acute Viral Pyrexia (Synthetic)")
            page.locator("#consult-notes").fill("Vitals stable; advised hydration and CBC monitoring.")
            page.locator("#consult-advice").fill("Paracetamol PRN fever; review within 48h.")
            page.get_by_label("Medicine name for row 1").fill("Paracetamol 650mg")
            page.get_by_label("Dosage for row 1").fill("1 tablet")
            page.get_by_label("Frequency for row 1").fill("1-0-1")
            page.get_by_label("Duration for row 1").fill("3 days")
            page.get_by_label("Instructions for row 1").fill("After meals")
            save_btn.click()
            page.get_by_text("Consultation completed and locked (read-only)").wait_for(
                state="visible", timeout=TIMEOUT_MS
            )

            sign_out(page)

            # 3D. Reception Admits Patient, Allocates Available Bed & Creates Itemized Bill
            log("3D. Signing in as RECEPTION -> IPD Admission & Itemized Bill...")
            sign_in(page, "reception@hims.demo", DEMO_RECEPTION_PASSWORD)
            page.goto(f"{BASE_URL}/admissions?patientId={patient_id}", wait_until="domcontentloaded")
            wait_settled(page)
            page.wait_for_function(
                "(pid) => document.querySelector('#admit-patient')?.value === pid",
                arg=patient_id,
                timeout=TIMEOUT_MS,
            )
            select_option_matching(page.locator("#admit-doctor"), "Sharma")

            avail_bed = page.locator('button[aria-label^="Bed "]:not([disabled])').first
            avail_bed.wait_for(state="visible", timeout=TIMEOUT_MS)
            avail_bed.click()
            page.locator("#admit-reason").fill("[PW-E2E] Inpatient observation & IV fluids")
            page.get_by_role("button", name="Admit Patient & Allocate Bed").click()
            page.locator('[role="status"]').filter(
                has_text=re.compile(r"admit|allocated", re.I)
            ).first.wait_for(state="visible", timeout=TIMEOUT_MS)

            adm_search = page.get_by_label("Search admissions by UHID, patient, or bed number")
            adm_search.fill(uhid)
            adm_row = page.locator(f'tr:has-text("{uhid}")').first
            adm_row.wait_for(state="visible", timeout=TIMEOUT_MS)

            discharge_link = adm_row.locator('a[href^="/discharges?admissionId="]').first
            discharge_href = discharge_link.get_attribute("href") or ""
            adm_match = re.search(r"admissionId=([^&]+)", discharge_href)
            assert_true(bool(adm_match), f"Could not extract admissionId from {discharge_href!r}")
            admission_id = adm_match.group(1)
            log(f"    Admitted patient admissionId={admission_id}")

            open_bill_link = adm_row.locator('a[href^="/billing/"]')
            if open_bill_link.count() > 0:
                bill_href = open_bill_link.first.get_attribute("href") or ""
                page.goto(f"{BASE_URL}{bill_href}", wait_until="domcontentloaded")
                wait_settled(page)
            else:
                create_bill_href = adm_row.locator('a[href^="/billing?patientId="]').first.get_attribute("href") or ""
                page.goto(f"{BASE_URL}{create_bill_href}", wait_until="domcontentloaded")
                wait_settled(page)
                page.wait_for_function(
                    "([pid, aid]) => document.querySelector('#bill-patient')?.value === pid && document.querySelector('#bill-admission')?.value === aid",
                    arg=[patient_id, admission_id],
                    timeout=TIMEOUT_MS,
                )
                page.get_by_role("button", name="Create Bill & Add Items").click()
                page.wait_for_url(re.compile(r".*/billing/[^/]+$"), timeout=TIMEOUT_MS)
                wait_settled(page)

            bill_url = page.url
            bill_id = bill_url.rstrip("/").split("/")[-1]
            log(f"    Opened itemized billId={bill_id}")

            # Reception MUST NOT see Admin Refund form
            assert_true(
                page.get_by_text("Issue Refund (Admin)").count() == 0,
                "RECEPTION role must NOT see Admin-only Issue Refund card",
            )

            # Add two charge lines (Consult ₹1000 + Lab Panel ₹500) so removing Lab Panel post-refund leaves an active settled item
            page.get_by_label("Charge category").select_option("CONSULTATION")
            page.get_by_label("Charge description").fill("PW-E2E Specialist Consultation")
            page.get_by_label("Quantity").fill("1")
            page.get_by_label("Unit price in INR").fill("1000")
            page.locator('form:has-text("Add Charge Line")').get_by_role("button", name="Add").click()
            page.locator('tr:has-text("PW-E2E Specialist Consultation")').wait_for(
                state="visible", timeout=TIMEOUT_MS
            )

            page.get_by_label("Charge category").select_option("LABORATORY")
            page.get_by_label("Charge description").fill("PW-E2E Diagnostic Viral Panel")
            page.get_by_label("Quantity").fill("1")
            page.get_by_label("Unit price in INR").fill("500")
            page.locator('form:has-text("Add Charge Line")').get_by_role("button", name="Add").click()
            page.locator('tr:has-text("PW-E2E Diagnostic Viral Panel")').wait_for(
                state="visible", timeout=TIMEOUT_MS
            )

            # 3E. Verify Unpaid Discharge Gate Blocks + ConfirmModal Escape
            log("3E. Testing server-side discharge gate & ConfirmModal keyboard Escape...")
            page.goto(f"{BASE_URL}/discharges?admissionId={admission_id}", wait_until="domcontentloaded")
            wait_settled(page)
            page.get_by_text("Discharge Gate: BLOCKED (Pending Dues)").wait_for(
                state="visible", timeout=TIMEOUT_MS
            )
            page.locator("#discharge-diagnosis").fill("[PW-E2E] Resolved Viral Pyrexia")
            page.locator("#discharge-summary").fill("Afebrile over 24 hours; labs normalized.")
            page.locator("#discharge-advice").fill("Oral hydration & OPD follow-up in 7 days.")
            page.get_by_role("button", name="Complete Discharge & Release Bed").click()

            modal = page.locator('[role="dialog"][aria-modal="true"]')
            modal.wait_for(state="visible", timeout=TIMEOUT_MS)
            page.keyboard.press("Escape")
            modal.wait_for(state="hidden", timeout=TIMEOUT_MS)

            # Re-open and confirm -> backend 409 alert
            page.get_by_role("button", name="Complete Discharge & Release Bed").click()
            modal.wait_for(state="visible", timeout=TIMEOUT_MS)
            modal.get_by_role("button", name="Finalize Discharge").click()
            page.locator('[role="alert"]').wait_for(state="visible", timeout=TIMEOUT_MS)

            # Settle bill as Reception
            page.goto(bill_url, wait_until="domcontentloaded")
            wait_settled(page)
            balance_text = page.locator('div:has(> p:text-is("Outstanding Balance")) p').nth(1).inner_text()
            balance_paise = parse_inr_to_paise(balance_text)
            assert_true(balance_paise > 50000, f"Expected > Rs.500 due, saw {balance_text!r}")

            page.locator("#payment-amount-inr").fill(f"{balance_paise / 100:.2f}")
            page.locator("#payment-mode").select_option("UPI")
            page.locator("#payment-reference").fill(f"PW-E2E-PAY-{run_id}")
            page.get_by_role("button", name="Record Payment").click()
            page.locator('[role="status"]').filter(
                has_text=re.compile(r"payment|recorded", re.I)
            ).first.wait_for(state="visible", timeout=TIMEOUT_MS)
            page.locator('span:text-is("PAID")').wait_for(state="visible", timeout=TIMEOUT_MS)

            # 3F. Verify I2.1 Over-Credit Protection & Admin Refund
            log("3F. Verifying I2.1 credit-balance guard & Admin Refund flow...")
            lab_row = page.locator('tr:has-text("PW-E2E Diagnostic Viral Panel")')
            lab_row.get_by_role("button", name="Delete item").click()
            page.locator('[role="alert"]').wait_for(state="visible", timeout=TIMEOUT_MS)
            assert_true(
                lab_row.is_visible(),
                "Lab Panel row must remain when refund has not yet been issued",
            )

            sign_out(page)
            sign_in(page, "admin@hims.demo", DEMO_ADMIN_PASSWORD)
            page.goto(bill_url, wait_until="domcontentloaded")
            wait_settled(page)

            page.get_by_role("heading", name="Issue Refund (Admin)").wait_for(
                state="visible", timeout=TIMEOUT_MS
            )
            subtotal_paise = parse_inr_to_paise(
                page.locator('div:has(> p:text-is("Subtotal")) p').nth(1).inner_text()
            )
            paid_paise = parse_inr_to_paise(
                page.locator('div:has(> p:text-is("Paid")) p').nth(1).inner_text()
            )
            tax_label = page.locator('div:has(> p:has-text("Tax (")) p').first.inner_text()
            tax_match = re.search(r"Tax \(([\d.]+)%\)", tax_label)
            assert_true(bool(tax_match), f"Could not parse tax percentage from {tax_label!r}")
            tax_bps = round(float(tax_match.group(1)) * 100)
            rem_subtotal = subtotal_paise - 50_000
            rem_tax = (rem_subtotal * tax_bps + 5_000) // 10_000
            new_grand_total = rem_subtotal + rem_tax
            refund_paise = paid_paise - new_grand_total
            assert_true(refund_paise >= 50_000, f"Expected refund >= 50000 paise, computed {refund_paise}")

            page.locator("#refund-amount-inr").fill(f"{refund_paise / 100:.2f}")
            page.locator("#refund-mode").select_option("UPI")
            page.locator("#refund-reference").fill(f"PW-E2E-REF-{run_id}")
            page.locator("#refund-reason").fill("PW-E2E cancelled diagnostic viral panel")
            page.get_by_role("button", name="Record Refund").click()
            page.locator('[role="status"]').filter(
                has_text=re.compile(r"refund", re.I)
            ).first.wait_for(state="visible", timeout=TIMEOUT_MS)
            page.get_by_text("REFUND • UPI").first.wait_for(state="visible", timeout=TIMEOUT_MS)

            # Now delete PW-E2E Diagnostic Viral Panel -> returns to exact remaining settled balance & PAID!
            page.locator('tr:has-text("PW-E2E Diagnostic Viral Panel")').get_by_role(
                "button", name="Delete item"
            ).click()
            page.locator('tr:has-text("PW-E2E Diagnostic Viral Panel")').wait_for(
                state="detached", timeout=TIMEOUT_MS
            )
            page.locator('span:text-is("PAID")').wait_for(state="visible", timeout=TIMEOUT_MS)

            # 3G. Settled Discharge, Patient JourneyRail, and Audit Export Verification
            log("3G. Discharging settled patient, checking JourneyRail & Audit Export WebCrypto verification...")
            page.goto(f"{BASE_URL}/discharges?admissionId={admission_id}", wait_until="domcontentloaded")
            wait_settled(page)
            page.get_by_text("Discharge Gate: OPEN (Settled)").wait_for(
                state="visible", timeout=TIMEOUT_MS
            )
            page.locator("#discharge-diagnosis").fill("[PW-E2E] Resolved Viral Pyrexia")
            page.locator("#discharge-summary").fill("Afebrile over 24 hours; labs normalized; settled bill.")
            page.locator("#discharge-advice").fill("Oral hydration & OPD follow-up in 7 days.")
            page.get_by_role("button", name="Complete Discharge & Release Bed").click()
            page.locator('[role="dialog"][aria-modal="true"]').get_by_role(
                "button", name="Finalize Discharge"
            ).click()
            discharge_ok = page.locator('[role="status"]').filter(
                has_text=re.compile(r"discharged successfully", re.I)
            ).first
            discharge_ok.wait_for(state="visible", timeout=TIMEOUT_MS)
            assert_true(
                "discharged successfully" in discharge_ok.inner_text().lower(),
                f"Expected discharge success message, got {discharge_ok.inner_text()!r}",
            )

            # Patient Profile + JourneyRail
            page.goto(f"{BASE_URL}/patients/{patient_id}", wait_until="domcontentloaded")
            wait_settled(page)
            check_wcag_and_layout(page, "/patients/[id]", 1280, check_contrast=True)
            page.get_by_text(uhid).first.wait_for(state="visible", timeout=TIMEOUT_MS)

            # Audit Logs Export + WebCrypto verification (Admin)
            page.goto(f"{BASE_URL}/audit-logs", wait_until="domcontentloaded")
            wait_settled(page)
            check_wcag_and_layout(page, "/audit-logs", 1280, check_contrast=True)
            page.get_by_role("button", name="Generate Audit Export").click()
            page.get_by_text("Tamper-Evident Audit Bundle Ready").wait_for(
                state="visible", timeout=TIMEOUT_MS
            )
            page.get_by_text(re.compile(r"WebCrypto Verified \(\d+ records\)")).wait_for(
                state="visible", timeout=TIMEOUT_MS
            )

            # 3H. Holistic & Integrative Care (Phases 18-23): init 7 services, WCAG checks, ADMIN 403 on MH notes
            log("3H. Verifying /hic/* interactive views, WCAG labels, and ADMIN 403 on MentalHealthNote...")
            page.goto(f"{BASE_URL}/hic", wait_until="domcontentloaded")
            wait_settled(page)
            check_wcag_and_layout(page, "/hic", 1280, check_contrast=True)
            page.get_by_role("button", name="Initialize Default 7 Services").click()
            page.locator('[role="status"]').filter(
                has_text=re.compile(r"Initialized 7 default", re.I)
            ).first.wait_for(state="visible", timeout=TIMEOUT_MS)

            for hic_route in ["/hic/nutrition", "/hic/wellness", "/hic/reviews"]:
                page.goto(f"{BASE_URL}{hic_route}", wait_until="domcontentloaded")
                wait_settled(page)
                check_wcag_and_layout(page, hic_route, 1280, check_contrast=True)

            page.goto(f"{BASE_URL}/hic/mental-health", wait_until="domcontentloaded")
            wait_settled(page)
            check_wcag_and_layout(page, "/hic/mental-health", 1280, check_contrast=True)
            page.get_by_text(re.compile(r"Access restricted \(403\)")).wait_for(
                state="visible", timeout=TIMEOUT_MS
            )

            csp_violations_final = page.evaluate("() => window.__cspViolations || []")
            assert_true(
                len(csp_violations_final) == 0,
                f"CSP violations observed during E2E flow: {csp_violations_final}",
            )
            tracker.assert_clean()
            log(f"PASS: Complete browser E2E, CSP nonce, AXTree, WCAG, responsive (375/768/1280), and Increment 2 refund flow succeeded (UHID={uhid}).")
        finally:
            context.close()
            browser.close()


if __name__ == "__main__":
    try:
        run_suite()
    except Exception as exc:
        print(f"[browser-e2e] FAILED: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
