# Findings & Research Log: Upgraded Tenant Vision App

## 1. Project Requirements & Discovery
- **North Star:** Complete end-to-end management of houses and rooms for rent, including room vacancies, tenant allocation, rent calculation, payment gateway integration, and receipt generation.
- **Source of Truth:** Supabase PostgreSQL Database (`db.egilvyktiymceducwfzl.supabase.co`).
  - Organization: `GTRONICS` (ID: `dlkgvjbtroykpbafigeq`)
  - Project Ref: `egilvyktiymceducwfzl` (Region: `eu-west-1`, Status: `ACTIVE_HEALTHY`)
  - Supabase URL: `https://egilvyktiymceducwfzl.supabase.co`
- **Delivery Outputs:**
  1. **Android Mobile App:** Flutter Android build (APK / App Bundle).
  2. **Web Application:** Flutter Web responsive dashboard.
- **Payment Strategy:** Modular architecture; provider keys left blank in `.env` for now. Supports recording manual/cash payments, direct bank/mobile reference, and prepared for pluggable digital gateway checkout.

## 2. Supabase Infrastructure & Verification (Phase 2 Link Complete)
- **Live Tables in `public` schema:**
  1. `houses` (RLS enabled, policies active)
  2. `rooms` (RLS enabled, policies active)
  3. `tenants` (RLS enabled, policies active)
  4. `payments` (RLS enabled, policies active)
  5. `utilities` (RLS enabled, policies active)
- **Connectivity Handshake:**
  - Automated script `tools/verify_supabase_link.mjs` executed.
  - Successfully pinged endpoint, created test record (`__HANDSHAKE_TEST_HOUSE__`), queried record back with matching attributes, and deleted test record.
  - Handshake status: **100% Verified**.

## 3. Environment & Toolchain
- **Flutter SDK:** Located at `C:\flutter\bin\flutter.bat`
  - Version: Flutter 3.35.7 (channel stable)
  - Dart SDK: 3.9.2
- **Node.js:** v24.16.0
