"""
Batch E3-B (#30): Hindi (`?lang=hi`) Responsive Playwright Verification Sweep.
Tests `/kiosk`, `/book`, `/queue/<code>`, and `/display/<facilityCode>` in Hindi
at 375x812 (mobile), 768x1024 (tablet), and 1280x800 (desktop).

Asserts:
- Devanagari text renders (`[\u0900-\u097F]`) on every page.
- Zero horizontal overflow (`scrollWidth <= innerWidth + 1`).
- Zero console errors, zero page errors, zero CSP violations.
- Zero unexpected HTTP >=400 responses (public tracker test uses a valid seeded/synthetic code if provided).
"""
import os
import re
import sys
from playwright.sync_api import sync_playwright

BASE_URL = os.environ.get("BASE_URL", "http://127.0.0.1:3199").rstrip("/")
FACILITY_CODE = os.environ.get("FACILITY_CODE", "MAIN")
TRACKER_CODE = os.environ.get("TRACKER_CODE", "")

VIEWPORTS = [
    ("mobile-375", 375, 812),
    ("tablet-768", 768, 1024),
    ("desktop-1280", 1280, 800),
]

PAGES = [
    ("/kiosk?lang=hi", "kiosk"),
    ("/book?lang=hi", "book"),
    (f"/display/{FACILITY_CODE}?lang=hi", "display"),
    (f"/queue/{TRACKER_CODE or 'INVALID-DEMO-CODE-CHECK'}?lang=hi", "tracker"),
]

DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")


def main() -> int:
    failures: list[str] = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        for vp_name, width, height in VIEWPORTS:
            context = browser.new_context(viewport={"width": width, "height": height})
            page = context.new_page()
            console_errors: list[tuple[str, str]] = []
            page_errors: list[str] = []
            csp_violations: list[str] = []
            bad_responses: list[str] = []
            page.add_init_script(
                "window.__cspViolations = []; document.addEventListener('securitypolicyviolation', e => window.__cspViolations.push(e.violatedDirective + ' ' + e.blockedURI));"
            )

            page.on(
                "console",
                lambda msg: console_errors.append((msg.text, (msg.location or {}).get("url", "")))
                if msg.type == "error"
                else None,
            )
            page.on("pageerror", lambda err: page_errors.append(str(err)))
            page.on(
                "response",
                lambda res: bad_responses.append(f"{res.status} {res.url}")
                if res.status >= 400
                and not (
                    res.status == 404
                    and "/api/public/queue/INVALID-DEMO-CODE-CHECK" in res.url
                    and not TRACKER_CODE
                )
                else None,
            )

            for route, label in PAGES:
                url = f"{BASE_URL}{route}"
                page.goto(url, wait_until="load", timeout=30_000)
                page.wait_for_timeout(1200)
                csp_violations.extend(page.evaluate("() => window.__cspViolations || []"))

                body_text = page.evaluate("() => document.body.innerText || ''")
                has_hindi = bool(DEVANAGARI_RE.search(body_text))
                metrics = page.evaluate(
                    "() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })"
                )
                overflow = metrics["sw"] > metrics["iw"] + 1
                print(
                    f"[HI-E2E] {vp_name:12s} {label:8s} hindi={has_hindi} "
                    f"scrollW={metrics['sw']} innerW={metrics['iw']} overflow={overflow}"
                )
                if not has_hindi:
                    failures.append(f"{vp_name} {label}: missing Devanagari text")
                if overflow:
                    failures.append(
                        f"{vp_name} {label}: horizontal overflow ({metrics['sw']} > {metrics['iw']})"
                    )

            # Filter only the expected fallback tracker 404 console error (not unrelated asset/API 404s)
            filtered_console = [
                f"{text} ({loc})"
                for text, loc in console_errors
                if not (
                    not TRACKER_CODE
                    and "404 (Not Found)" in text
                    and ("INVALID-DEMO-CODE-CHECK" in text or "INVALID-DEMO-CODE-CHECK" in loc)
                )
            ]
            if filtered_console:
                failures.append(f"{vp_name}: console errors: {filtered_console}")
            if csp_violations:
                failures.append(f"{vp_name}: CSP violations: {csp_violations}")
            if page_errors:
                failures.append(f"{vp_name}: page errors: {page_errors}")
            if bad_responses:
                failures.append(f"{vp_name}: unexpected HTTP >=400: {bad_responses}")
            context.close()
        browser.close()

    if failures:
        print("HINDI_RESPONSIVE_FAIL:")
        for f in failures:
            print(" -", f)
        return 1
    print("HINDI_RESPONSIVE_OK: all 4 pages x 3 viewports passed in Hindi (hi).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
