# UI/UX Design System (`design.md`)

## 1. Product Identity & Visual Philosophy
- **Identity:** **HIMSS Portal** — Clinical Operations Workspace.
- **Design Goal:** High-clarity, calm, clinical hospital software optimized for fast data entry, unmistakable status visibility, and zero clutter across outpatient and inpatient operational workflows.
- **Tone:** Crisp white surfaces, soft slate borders, high-contrast clinical typography, and semantic color-coded status pills.

## 2. Color Palette & Tokens (Tailwind CSS)
| Role | Hex / Tailwind Token | Usage |
| :--- | :--- | :--- |
| **Primary Brand** | `#0F766E` (`teal-700`) / `#0D9488` (`teal-600`) | Primary CTAs, active nav highlights, links |
| **App Background** | `#F8FAFC` (`slate-50`) | Main workspace canvas |
| **Card / Surface** | `#FFFFFF` (`white`) | Panels, tables, forms, modals |
| **Border / Divider** | `#E2E8F0` (`slate-200`) | Table dividers, card outlines, inputs |
| **Primary Text** | `#0F172A` (`slate-900`) | Headings, patient names, primary values |
| **Secondary Text** | `#475569` (`slate-600`) | Labels, metadata, helper text |
| **Success / Available / Paid** | `#15803D` on `#DCFCE7` (`emerald/green`) | Available beds, Paid status, Discharged |
| **Info / Booked / Occupied** | `#1D4ED8` on `#DBEAFE` (`blue`) | Confirmed, Occupied beds, Admitted |
| **Warning / Partial / Cleaning** | `#B45309` on `#FEF3C7` (`amber`) | Partially Paid, Cleaning, Checked-in |
| **Danger / Unpaid / Maintenance** | `#B91C1C` on `#FEE2E2` (`red`) | Unpaid dues, Maintenance, Cancelled, Errors |

## 3. Typography & Spacing
- **Font Family:** `Inter` / system sans-serif (`ui-sans-serif`) for UI; monospace (`ui-monospace`) for UHIDs, Bill numbers, and timestamps/monetary alignment (`tabular-nums`).
- **Hierarchy:** Page title `24px` semibold; Section title `16px` semibold; Table/Form text `14px`; Captions/Metadata `12px`.
- **Spacing Scale:** `4px` base unit; Card padding `16px–24px`; Form field vertical gap `16px`; Table cell padding `12px 16px`.

## 4. Layout & Role-Based Navigation
- **Shell:** Fixed left sidebar (`240px`) on desktop (`lg:`), collapsible slide-over drawer on tablet/mobile (`< 1024px`), top sticky bar (`64px`) showing active page title, evaluation/synthetic-data indicator, current user name + role badge, and **Sign Out** button.
- **Sidebar Items (Filtered by Role):**
  - **All Roles:** Dashboard, Patients
  - **Admin & Reception:** Appointments, Wards & Beds, Admissions, Billing & Payments, Discharges, Reports
  - **Doctor:** My Appointments / Consultations, Patients, Inpatients (read-only)
  - **Admin Only:** Doctors Management, User Management, Audit Logs

## 5. Core UI Components & Standards
- **Buttons:** Primary (`teal-700`), Secondary (`white` + `slate-300` border), Danger (`red-600` for cancel/deactivate/override). Minimum `40px` touch/click height.
- **Forms:** Accessible `<label>` paired with `id`, required field indicators, inline validation errors below fields, disabled submit state with spinner during network calls.
- **Tables & Lists:** Responsive horizontal scroll wrapper on mobile, sticky headers where long, live search bar, status filter pills/dropdown, clear row actions (`View Profile`, `Consult`, `Admit`, `Bill`, `Discharge`).
- **Cards:** Dashboard KPI cards showing icon, metric value (`tabular-nums`), label, and quick link to filtered list.
- **Status Badges:** Rounded pill (`rounded-full px-2.5 py-0.5 text-xs font-medium`) with clear text + semantic contrast (`>= 4.5:1`).
- **Dialogs & Confirmations:** Modal confirmation required before destructive or irreversible actions:
  - Cancelling an appointment
  - Deactivating a user or doctor
  - Finalising patient discharge (showing final bill summary & balance status)
  - Admin pending-dues discharge override (requiring typed reason)

## 6. States & Accessibility
- **Loading State:** Skeleton rows or centered inline spinner (`aria-busy="true"`).
- **Empty State:** Icon + clear message + primary action button (e.g., *"No patients found. Register your first patient."*).
- **Error State:** Dismissible alert banner with actionable guidance (`role="alert"`).
- **Accessibility:** Keyboard-navigable controls, visible focus rings (`focus-visible:ring-2 focus-visible:ring-teal-600`), contrast compliance, and non-color-dependent status text.
