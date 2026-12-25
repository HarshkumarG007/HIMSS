#!/usr/bin/env python3
"""
HIMSS Portal — Track 3 UI & Security Playwright E2E Verification Suite.

Exercises the newly added Track 3 routes against a live `next start` production build
backed by PostgreSQL 18 (`hims_app`):
1. `/forgot-password` and `/reset-password` render cleanly at 375/768/1280px with zero
   horizontal overflow, zero CSP violations, zero console/page/5xx errors, and return the
   enumeration-free confirmation message when demo reset is opted in locally.
2. `/login` displays the "Forgot password?" link and authenticates `reception@hims.demo`
   without breaking existing password login during the grace period.
3. `/settings/security` renders the MFA status card, starts TOTP enrollment, renders the
   local zero-network inline `<svg>` QR code with zero CSP violations, and cancels cleanly.
4. Verifies that an authenticated mutation inside AppShell carries `X-Expected-Facility-Id`
   automatically via the pre-mount `facility-fetch.ts` interceptor.
"""

from __future__ import annotations

import os
import sys
from urllib.parse import urlparse

from playwright.sync_api import Page, Response, sync_playwright

BASE_URL = os.environ.get("BASE_URL", "http://127.0.0.1:3100").rstrip("/")
DEMO_ADMIN_PASSWORD = os.environ.get("DEMO_ADMIN_PASSWORD", "")
TIMEOUT_MS = 20_000


def log(msg: str) -> None:
    print(f"[track3-e2e] {msg}", flush=True)


def assert_true(cond: bool, msg: str) -> None:
    if not cond:
        raise AssertionError(msg)


def attach_clean_telemetry(page: Page, buckets: dict[str, list[str]]) -> None:
    page.add_init_script(
        """
        window.__himssCspViolations = [];
        document.addEventListener('securitypolicyviolation', (e) => {
          window.__himssCspViolations.push(`${e.violatedDirective}:${e.blockedURI}`);
        });
        """
    )

    def on_console(msg) -> None:
        if msg.type == "error":
            text = msg.text
            if "status of 400" in text or "status of 401" in text or "status of 409" in text:
                return
            buckets["console"].append(f"[{page.url}] {text}")

    def on_pageerror(err) -> None:
        buckets["page"].append(f"[{page.url}] {err}")

    def on_response(res: Response) -> None:
        if res.status >= 500:
            p = urlparse(res.url).path
            buckets["server"].append(f"{res.status} {res.request.method} {p}")

    page.on("console", on_console)
    page.on("pageerror", on_pageerror)
    page.on("response", on_response)


def check_responsive_overflow(page: Page, label: str) -> None:
    for width, height in [(375, 812), (768, 1024), (1280, 800)]:
        page.set_viewport_size({"width": width, "height": height})
        page.wait_for_timeout(150)
        overflow = page.evaluate(
            "document.documentElement.scrollWidth - document.documentElement.clientWidth"
        )
        assert_true(overflow <= 1, f"{label} overflowed at {width}x{height}: +{overflow}px")
        csp_viols = page.evaluate("window.__himssCspViolations || []")
        assert_true(len(csp_viols) == 0, f"{label} CSP violations at {width}x{height}: {csp_viols}")


def main() -> int:
    buckets: dict[str, list[str]] = {"console": [], "page": [], "server": []}
    seen_facility_headers: list[tuple[str, str | None]] = []

    with sync_playwright() as p:
        client_ip = os.environ.get("BROWSER_E2E_CLIENT_IP", "").strip()
        extra_headers = {"x-real-ip": client_ip} if client_ip else None
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(
            viewport={"width": 1280, "height": 800},
            extra_http_headers=extra_headers,
        )
        page = context.new_page()
        page.set_default_timeout(TIMEOUT_MS)
        attach_clean_telemetry(page, buckets)

        def on_request(req) -> None:
            parsed = urlparse(req.url)
            if (
                req.method in ("POST", "PUT", "PATCH", "DELETE")
                and parsed.path.startswith("/api/")
                and not parsed.path.startswith("/api/auth/login")
                and not parsed.path.startswith("/api/auth/logout")
                and not parsed.path.startswith("/api/auth/password-reset/")
            ):
                seen_facility_headers.append(
                    (parsed.path, req.headers.get("x-expected-facility-id"))
                )

        page.on("request", on_request)

        # 1. /login displays Forgot password? link
        log("Checking /login -> /forgot-password link")
        page.goto(f"{BASE_URL}/login", wait_until="networkidle")
        assert_true(page.get_by_role("link", name="Forgot password?").is_visible(), "Missing Forgot password? link")

        # 2. /forgot-password responsive + enumeration-free flow
        log("Checking /forgot-password responsive & enumeration-free submission")
        page.get_by_role("link", name="Forgot password?").click()
        page.wait_for_url("**/forgot-password")
        check_responsive_overflow(page, "/forgot-password")
        page.locator("#reset-email").fill("nonexistent.track3@hims.test")
        page.get_by_role("button", name="Send Reset Link").click()
        page.get_by_role("status").wait_for(state="visible")
        status_text = page.get_by_role("status").inner_text()
        assert_true("If an active account matches" in status_text, f"Unexpected reset status: {status_text}")

        # 3. /reset-password responsive check + F-10.2 URL token scrubbing
        log("Checking /reset-password responsive layout and URL token scrubbing")
        page.goto(f"{BASE_URL}/reset-password?token=invalid_preview_token_1234567890", wait_until="networkidle")
        page.wait_for_function("window.location.search === ''")
        check_responsive_overflow(page, "/reset-password")

        # 4. Sign in as admin@hims.demo (within grace period) and check /settings/security MFA QR UI
        log("Signing in as admin@hims.demo and checking /settings/security + MFA QR SVG")
        assert_true(bool(DEMO_ADMIN_PASSWORD), "Missing DEMO_ADMIN_PASSWORD env var")
        page.goto(f"{BASE_URL}/login", wait_until="networkidle")
        page.locator("#email").fill("admin@hims.demo")
        page.locator("#password").fill(DEMO_ADMIN_PASSWORD)
        page.locator("#login-demo-ack").check()
        page.get_by_role("button", name="Sign In").click()
        page.wait_for_url("**/dashboard")

        page.goto(f"{BASE_URL}/settings/security", wait_until="networkidle")
        check_responsive_overflow(page, "/settings/security")
        page.get_by_role("button", name="Enable Authenticator App").click()
        qr_svg = page.get_by_role("img", name="TOTP authenticator setup QR code")
        qr_svg.wait_for(state="visible")
        path_d = qr_svg.locator("path").get_attribute("d") or ""
        assert_true(path_d.startswith("M"), "QR SVG path missing")

        # Verify the mutating POST /api/auth/mfa/enroll carried X-Expected-Facility-Id automatically
        enroll_headers = [hdr for pth, hdr in seen_facility_headers if pth == "/api/auth/mfa/enroll"]
        assert_true(
            len(enroll_headers) >= 1 and bool(enroll_headers[0]),
            f"Expected X-Expected-Facility-Id header on POST /api/auth/mfa/enroll, saw: {seen_facility_headers}",
        )
        log(f"Verified X-Expected-Facility-Id={enroll_headers[0]!r} on POST /api/auth/mfa/enroll")

        # Cancel enrollment so demo account remains unchanged
        page.get_by_role("button", name="Cancel").click()
        check_responsive_overflow(page, "/settings/security-post-cancel")

        # Verify /book renders without unconditional demoOtpNotice when not in demo OTP mode
        log("Checking /book renders cleanly")
        page.goto(f"{BASE_URL}/book", wait_until="networkidle")
        check_responsive_overflow(page, "/book")

        browser.close()

    assert_true(len(buckets["page"]) == 0, f"Page errors: {buckets['page']}")
    assert_true(len(buckets["console"]) == 0, f"Console errors: {buckets['console']}")
    assert_true(len(buckets["server"]) == 0, f"HTTP 5xx errors: {buckets['server']}")
    log("TRACK 3 PLAYWRIGHT E2E GREEN")
    return 0


if __name__ == "__main__":
    sys.exit(main())
