# 10 — WCAG 2.2 AA Accessibility & Clinical UX Assessment

**Methodology:** White-Box static inspection of `src/app/globals.css`, `src/app/layout.tsx`, `src/components/*` (`7` components), and all `15` App Router pages (`bd7b942`).  
**Untested Scope (`NOT TESTED`):** Automated headless Chromium contrast ratios, axe-core DOM checks, screen reader (NVDA/VoiceOver) walkthroughs, and real `375px`/`768px`/`1280px` viewport renders were not run because Chrome remote debugging was unavailable.

---

## 1. Verified Accessibility Strengths Observed

| WCAG 2.2 Criterion | Implementation Observed | File Reference |
|---|---|---|
| **2.4.1 Bypass Blocks** | Hidden `"Skip to content"` anchor moving keyboard focus to `<main id="main-content" tabIndex={-1}>` | [AppShell.tsx](file:///c:/Users/Lenovo/Downloads/HIMSS/src/components/AppShell.tsx) |
| **1.4.1 Use of Color** | Every status pill combines border, label text, and semantic `lucide-react` icon (`aria-hidden="true"`) | [StatusBadge.tsx](file:///c:/Users/Lenovo/Downloads/HIMSS/src/components/StatusBadge.tsx) |
| **2.4.7 / 2.4.11 Focus Visible** | Global `:focus-visible` `2px solid #0f6b63` (`outline-offset: 2px`) | [globals.css](file:///c:/Users/Lenovo/Downloads/HIMSS/src/app/globals.css) |
| **2.3.3 Motion & Clinical Readability** | `@media (prefers-reduced-motion: reduce)` disables animations; `font-variant-numeric: tabular-nums` aligns currency/UHIDs | [globals.css](file:///c:/Users/Lenovo/Downloads/HIMSS/src/app/globals.css) |
| **4.1.2 Dialogs & Destructive Gates** | `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, `Escape` dismissal; discharge override shows live char counter & audit acknowledgement | [ConfirmModal.tsx](file:///c:/Users/Lenovo/Downloads/HIMSS/src/components/ConfirmModal.tsx), [discharges/page.tsx](file:///c:/Users/Lenovo/Downloads/HIMSS/src/app/(dashboard)/discharges/page.tsx) |
| **Clinical Workflow UX** | Disabled occupied bed tiles with occupant UHID in `BedPickerBoard`; 6-stage `JourneyRail`; `aria-busy` `LoadingSkeleton`s on core flows | [BedPickerBoard.tsx](file:///c:/Users/Lenovo/Downloads/HIMSS/src/components/BedPickerBoard.tsx), [JourneyRail.tsx](file:///c:/Users/Lenovo/Downloads/HIMSS/src/components/JourneyRail.tsx) |

---

## 2. Identified Accessibility & UX Gaps

1. **Missing Programmatic `htmlFor` / `id` Label Bindings (`WCAG 1.3.1 / 4.1.2`, Medium UX Gap, `R-09`):**
   - `git grep -c "htmlFor" src/app/` found `htmlFor` **only** in [login/page.tsx](file:///c:/Users/Lenovo/Downloads/HIMSS/src/app/(auth)/login/page.tsx). Dashboard forms (`patients/page.tsx`, `appointments/page.tsx`, `admissions/page.tsx`, `wards/page.tsx`, `billing/[id]/page.tsx`, `discharges/page.tsx`, `doctors/page.tsx`, `users/page.tsx`) render `<label>` above controls without matching `htmlFor`/`id`, hindering screen-reader label announcement and click-to-focus.
2. **Inconsistent Loading & Status Landmarks (`WCAG 4.1.3`, Minor Gap, `R-09`):**
   - [audit-logs/page.tsx](file:///c:/Users/Lenovo/Downloads/HIMSS/src/app/(dashboard)/audit-logs/page.tsx) and [reports/page.tsx](file:///c:/Users/Lenovo/Downloads/HIMSS/src/app/(dashboard)/reports/page.tsx) still render plain `<p>Loading...</p>` instead of `<SkeletonTable />` (`role="status"` + `aria-busy="true"`).
   - Several non-error `div` banners (`audit-logs/page.tsx`, `users/page.tsx`, `doctors/page.tsx`) omit `role="alert"` / `aria-live="polite"`.
3. **Unverified Runtime Checks (`NOT TESTED`):** Computed WCAG color contrast (`>= 4.5:1` for amber/teal/slate badges) and mobile `375px` table overflow require live browser DevTools testing before final AA sign-off.
