# THIRD-PARTY SERVICES & DATA FLOWS (UNREVIEWED DRAFT)

> **Status:** `UNREVIEWED DRAFT` · Last reviewed: `2026-12-24`

| Service / Dependency | Role in Demo | Status / Risk |
|---|---|---|
| Vercel (Hobby Free Tier) | Evaluation web hosting & preview builds | US/global edge — **no India residency guarantee or SLA** |
| Neon Postgres (Free Tier) | Evaluation database (`himss2-dev` at 43 migrations; `production` frozen at 16) | **Not** `ap-south-1` residency assured; limited free-tier snapshot slot |
| GitHub Actions | CI (`verify`, `pg-verify`, `browser-verify`, `onprem-docker-verify`) | Disposable CI PostgreSQL 18 containers; synthetic data only |
| External Video Rooms (e.g., Jitsi) | User-supplied HTTPS URLs on `/telemedicine` | **NOT hosted or controlled by HospitalOS**; public rooms are NOT hospital-grade encrypted clinical infra |
| Resend / SMS / Meta WhatsApp | Optional adapter code only | **Inactive (`DEMO_NOOP` / fail-closed)** on ₹0 demo |
| NHA ABDM / PM-JAY / Payment Gateways | **Not connected** | Zero outbound live calls |
| AWS S3 / Cloudflare R2 / MinIO | Optional `S3_PRIVATE` contract | **Fails closed** until buyer provisions India-region bucket |
| Open-source npm/Cargo packages | Runtime & build dependencies | Gated by `npm run audit:deps` (`critical=0`); SBOM/commercial license audit recommended pre-sale |
