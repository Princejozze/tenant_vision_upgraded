# Project Constitution: Upgraded Tenant Vision App

> Complete JSON Data Schemas & Behavioral Rules are defined in [gemini.md](file:///c:/Users/LENOVO/GLSDYNESS/new_tenant_vision_app/upgraded%20tenant%20app/gemini.md).

## Quick Reference
- **Root Directory:** `c:\Users\LENOVO\GLSDYNESS\new_tenant_vision_app\upgraded tenant app`
- **Current Phase:** Phase 7: Launch hardening (migrations 0023–0026 written; apply pending)
- **Primary Database:** Supabase PostgreSQL (`db.egilvyktiymceducwfzl.supabase.co`)
- **Delivery Targets:** Flutter Android APK + Flutter Web App + Static web on Cloudflare Pages (`node tools/build_site.mjs` → `dist/`)
- **Layer Structure:**
  - Layer 1: SOPs in `architecture/`
  - Layer 2: Decision / Router / Provider state
  - Layer 3: Tools in `tools/` with scratch in `.tmp/`
- **Build Artifacts:**
  - Android APK: `build/app/outputs/flutter-apk/app-debug.apk` (79.6 MB)
  - Web Build: `build/web/` (live preview on `http://localhost:8085`)
