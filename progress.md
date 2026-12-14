# Progress Log: Upgraded Tenant Vision App

## Session Log

### 1. Protocol 0: Initialization
- **Status:** Completed
- Memory files initialized (`task_plan.md`, `findings.md`, `progress.md`, `gemini.md`, `claude.md`).
- Directory structure (`architecture/`, `tools/`, `.tmp/`) set up.

### 2. Phase 1: Blueprint
- **Status:** Completed & Approved
- Discovered requirements: House & room rental management, Supabase PostgreSQL backend, Android & Web Flutter outputs.
- Data schemas finalized in `gemini.md` for Houses, Rooms, Tenants, Payments, and Webhook callbacks.
- User confirmed payment credentials to remain modular/blank for now.

### 3. Phase 2: Link
- **Status:** Completed & Verified
- Generated `.env` with Supabase project URL and keys.
- Deployed PostgreSQL DDL migration `create_tenant_management_tables` into Supabase project `egilvyktiymceducwfzl` with 5 tables (`houses`, `rooms`, `tenants`, `payments`, `utilities`) and RLS policies.
- Executed automated handshake test via `tools/verify_supabase_link.mjs` (4/4 tests passed).

### 4. Phase 3: Architect (The 3-Layer Build)
- **Status:** Completed
- **Layer 1:** Authored 3 detailed SOPs in `architecture/`:
  - `sop_house_room_management.md` (State machine: vacant, occupied, maintenance).
  - `sop_rental_billing.md` (Deterministic rent calculation, overdue tracking).
  - `sop_payment_procedures.md` (Payment recording, receipt generation, immutability).
- **Layer 2 & 3:**
  - Configured `pubspec.yaml` with `supabase_flutter`, `provider`, `google_fonts`, `intl`.
  - Built Dart models: `House`, `Room`, `Tenant`, `Payment`.
  - Built reactive Supabase service layer: `SupabaseConfig`, `SupabaseHouseService`, `SupabaseTenantService`, `SupabasePaymentService`.

### 5. Phase 4: Stylize
- **Status:** Completed
- Built `ResponsiveScaffold` providing adaptive desktop NavigationRail and mobile BottomNavigationBar.
- Built `DashboardScreen` featuring live Supabase KPIs (properties, occupancy rate, total revenue, overdue tenant alerts).
- Built `PropertiesScreen` and `HouseRoomsScreen` with color-coded unit vacancy indicators (`Vacant` in green, `Occupied` in blue, `Maintenance` in amber).
- Built `TenantsScreen` with room allocation and checkout workflows.
- Built `PaymentsScreen` with instant receipt generator (`REC-YYYYMMDD-XXXX`) and receipt preview modal.

### 6. Phase 5: Trigger
- **Status:** Completed
- Ran `flutter analyze`: **0 errors, 0 warnings!**
- Ran `flutter build web`: **Successfully built `build/web`** (54.5s).
- Ran `flutter build apk --debug`: **Successfully built `build\app\outputs\flutter-apk\app-debug.apk`** (79.6 MB, Gradle assembleDebug in 48.3s).
- Verified live Supabase PostgreSQL connectivity & data operations (100% handshake passed via `tools/verify_supabase_link.mjs`).
- Started local web preview server on `http://localhost:8085` via `tools/serve_web.mjs`.
- Project Constitution (`gemini.md`) updated with maintenance logs.

### 7. Landing Page (Brand Entry Point)
- **Status:** Completed
- Built standalone marketing/entry page at `landing/index.html` (single file, no build step, no dependencies).
- **Brand derived from `design folder/logo.jpg`:** petrol-to-teal ramp (`#062A2A` ink, `#0F766E` teal, `#14B8A6` aqua, `#5EEAD4` mint, `#0369A1` deep blue) on a `#EFEDE6` plaster ground taken from the logo's engraved-wall photograph. Confirmed against the `designing-ui-ux-pro-max` "Real Estate/Property" palette, which independently returns `#0F766E` / `#14B8A6` / `#0369A1`.
- **Typography:** Outfit (display, matches the wordmark's wide geometric caps) + Rubik (body) + IBM Plex Mono (TZS figures, room codes, eyebrows). Sourced from the skill's "Startup Bold" pairing.
- **Conversion module:** the two doors — a phone-shaped panel (APK download) and a browser-chrome panel (web app sign-in), deliberately different shapes rather than twin cards.
- **Motion:** hero load stagger, IntersectionObserver section reveals, and a canvas iris anchored to the mark's own geometry (cx 58, cy 74, r 21.5 in the 120x116 box) that tracks the pointer and breathes. All motion gated behind `prefers-reduced-motion`.
- Copy uses real product facts: TZS plan prices from `SubscriptionPlan`, the `REC-YYYYMMDD-XXXX` receipt format, the 5 Supabase tables, and Pesapal as the gateway. Ledger figures are labelled as example data; no fabricated ratings or testimonials.

### 8. Post-Login Dashboard
- **Status:** Completed
- Built `landing/dashboard.html` — the screen a landlord lands on after signing in, referenced from the two "sign in" CTAs on `landing/index.html`. Same brand tokens as the marketing page; app chrome (topbar + property switcher + tab nav) instead of marketing nav.
- **Structure adapted from CareOps/Lintel-style dashboard references the user supplied**, grounded throughout in this app's real schema and screen copy rather than generic placeholder content:
  - Topbar: property switcher ("All properties"), add-property, search, theme toggle, notifications badge, avatar.
  - KPI row: Managed houses, Occupied rooms, Occupancy rate, Collected this week — mirrors the four cards already in `dashboard_screen.dart`.
  - Overdue banner + "Overdue tenants" panel use the real copy ("Balance Due") and receipt/status vocabulary from `tenants_screen.dart` / `payments_screen.dart`.
  - Financial trends: a hand-built two-series SVG line/area chart (Collected vs. Overdue balance) with a pointer-driven crosshair + tooltip, built per the `dataviz` skill's procedure.
  - Payment structure segmented bar uses the **real** `PaymentMethod` enum from `payment.dart` (Cash, M-Pesa, TigoPesa, Airtel Money, Bank Transfer) — not invented categories.
  - Property performance table reuses the Mikocheni House / Kinondoni Flats / Tegeta Annex world established on the marketing page.
- **Chart palette validated, not eyeballed:** ran `scripts/validate_palette.js` from the dataviz skill against both theme surfaces before use — light pair `#0D9488` (Collected) / `#C2410C` (Overdue) and dark pair `#17987F` / `#C96E28` both pass every check (lightness band, chroma floor, CVD separation, normal-vision floor, contrast). Kept separate from the status pill colors (paid/due/overdue) per the skill's rule that status color is never reused as series identity.
- Fixed a real CSS Grid bug during review: bare `1fr` tracks in `.kpi-row` (`repeat(4,1fr)`) default to `minmax(auto,1fr)`, letting a wide child force the row past the container; changed every track to `minmax(0,1fr)` plus defensive `min-width:0` on card/panel/stack wrappers.
- Verified `clientWidth === scrollWidth` (no page-level horizontal overflow) via an on-page readout captured through a real screenshot at 320/375/768/1024/1440px request widths — this Chrome install floors its actual layout viewport at ~500px regardless of `--window-size`, which had made two earlier mobile screenshots in this session look clipped; the on-page measurement confirmed there was no real bug.

### 9. Dashboard Restructure — Sidebar + Topstrip, Real Logo Assets
- **Status:** Completed
- Rebuilt `landing/dashboard.html`'s shell from the earlier topbar+tabs pattern to a **sidebar + topstrip** layout, structurally matching the Lintel dashboard reference the user supplied: fixed-width left sidebar (nav icons, active-item highlight, collapsible to an icon rail, desktop-persisted via `localStorage`), Settings/Support pinned to the sidebar's bottom, and a slim topstrip carrying a breadcrumb-style property switcher, add-property, search, theme toggle, notifications, and avatar. Below 880px the sidebar becomes an off-canvas drawer (hamburger + scrim + Escape-to-close), replacing the old horizontally-scrolling tab strip entirely.
- **Real logo assets** — the user supplied `design folder/logo 2 clear.png` and `logo with word aside.png` (both genuinely transparent, confirmed via alpha-channel inspection). Found and fixed a real bug already present in `index.html` (introduced by another process between turns): both files were used raw at 1024×1024, so the visible mark occupied only ~50-65% of a square nav slot under `object-fit:contain`, rendering as a tiny, oddly-padded icon. Rewrote `assets/logo_icon.png` in place (same filename `index.html` already references, so no HTML changes needed there) by isolating just the icon graphic from the stacked source (row-profile analysis found the icon/wordmark gap at y=659–705px) and centering it in a tight square — confirmed by re-screenshotting the marketing nav.
- **Sidebar logo bug found and fixed within this same turn:** the wordmark PNG's navy→teal→mint gradient is designed for a white background; placed directly in the sidebar it became illegible in dark mode (the dark end of the gradient disappeared into the dark surface — confirmed by pixel crop). Replaced with the icon-only mark plus live text using `color:var(--fg)`, the same theme-aware token already proven throughout the file — matches the pattern `index.html`'s nav already uses successfully.
- **Process note:** repeated headless Chrome screenshot invocations across this session (many via `timeout`-wrapped calls that didn't clean up child processes) accumulated dozens of zombie `chrome.exe` processes, destabilizing the system (`tasklist` itself began hanging). Stopped spawning further headless instances rather than risk `taskkill` closing the user's real browser windows; verified the final logo-contrast fix via static analysis instead (the CSS token is identical to ones already visually confirmed elsewhere in the same file) rather than a fresh screenshot. Worth a fresh terminal/reboot before the next heavy screenshot pass in this project.

### 10. Web Design System Rebuild — Modern SaaS, 60/30/10
- **Status:** Completed
- Rebuilt the web app on a **shared design system** instead of per-page styles, so the look now applies to every new page automatically:
  - `landing/assets/tv.css` — tokens, app shell, cards, stat tiles, tables, status pills, progress bars, lists, side drawer, responsive rules.
  - `landing/assets/tv-shell.js` — injects the sidebar + topbar from one `NAV` array; a page declares itself with `data-page` / `data-title` / `data-section`.
  - `landing/DESIGN_SYSTEM.md` — the rulebook for authoring new pages.
- **Reference followed:** the Pulse Clinic / Mondays / Sundays interfaces supplied by the user — left fixed sidebar with grouped section labels, sticky top header with breadcrumb + search + notifications + avatar, white cards on an off-white ground, 1px borders instead of heavy shadows, semantic status pills, monospace IDs and amounts, and a right-hand side drawer for record detail rather than a page navigation.
- **Colour ring reworked to 60/30/10** as instructed: 60% neutral (white surfaces on `#F6F8F7`), 30% brand green (sidebar wash `#F1F7F4`, active nav, primary buttons, stat icons, table header rows, links), 10% semantic amber/red/blue/grey reserved strictly for status.
- **No charts** — per the reference dashboards, meaning is carried by stat cards, tables, status pills and thin progress bars.
- **Logos used exactly as supplied, never regenerated:** `logo_wordmark.png` (horizontal lockup) in the sidebar brand slot and `logo_icon.png` (square) as favicon. Both sit on light surfaces only, since their navy→teal→mint gradient is designed for a white background — this is why the system commits to a light theme.
- **Pages built on the system:** `dashboard.html`, `properties.html`, `rooms.html`, `tenants.html`, `payments.html`, `overdue.html`. Every nav link resolves; `index.html` stays outside the system as the public marketing page.
- **Verified:** all six pages mount the shell, highlight the correct nav item, report zero JS errors, and have `scrollWidth === clientWidth` (no horizontal page overflow) at 1440px; drawer/hamburger behaviour confirmed at 820px.
- **Fixed during review:** tables were cramped in the dashboard's narrower column (status pills clipping, names wrapping) — added a `.compact` table variant, `white-space:nowrap` on name cells and a structured title/subtitle cell, and widened the main column ratio. Also reconciled figures that disagreed across pages: the overdue list now totals exactly the TZS 620,000 / 3 tenants quoted on the dashboard, tenants and payments screens.
- Previous versions of `dashboard.html` and `index.html` were backed up to the session scratchpad before the rewrite.

### 11. Marketing Landing Page — Rewritten Copy, Layered Photography, Animated Hero
- **Status:** Completed
- Rebuilt `landing/index.html` on the shared brand tokens via a new `landing/assets/tv-site.css`, so the public page and the admin app are now visibly the same product (same green ramp, same Inter + IBM Plex Mono pairing, same 60/30/10 ring) while keeping a marketing-scale layout and type.
- **Copy rewritten end to end.** New primary hook: *"Know who has paid. Before you ask."* — concrete about the landlord's actual pain rather than abstract "vision" wordplay. Section hooks: *"The month is short. But which room?"*, *"One house or ten. Same five minutes."*, *"Everything rent day needs. Nothing it does not."*, *"On the walk-around, or at the desk."*, *"Your next rent day can be quiet."* All body copy grounded in the real product — M-Pesa/TigoPesa/Airtel/Pesapal, TZS, numbered receipts, rooms carrying their own rent and status.
- **Photography:** hero now uses a layered two-photo composition — `real_house2.jpg` (dusk, warm-lit windows, reads as occupied) as the main shot with `hero_house.jpg` overlapping below-left; `real_house4.jpg` added as a third photo in the "Built for the block" split section.
- **Logo used four more ways, all on light surfaces** (its navy→teal→mint gradient only reads on light): wordmark in the nav and footer, icon as the app badge inside the floating "Rent received" card, icon in the property stamp over the split photo, and icon as the mark above the closing CTA.
- **Hero animation:** staggered entrance for eyebrow → headline → lead → CTAs → trust row; photo cards rise and scale in on a delay; two floating UI cards pop in with overshoot then drift continuously; slow ken-burns on the main photo; two drifting brand-green aurora blobs behind the composition; and pointer parallax that moves the two photos in opposite directions. Scroll-reveal for all lower sections. Every effect is disabled under `prefers-reduced-motion`, and all reveals resolve to the visible resting state.
- **Bug caught during build:** the hero entrance animation used `fill: both`, so its final transform out-ranked the inline transform the parallax writes and the parallax silently did nothing. Fixed by releasing the animation on `animationend`.
- **Refinements after first render:** feature grid was orphaning 2 of 6 cards on a second row (fixed to a 3+3 grid), pricing cards were uneven height (`align-items: stretch`), "Free" was rendering in the tabular money face (switched to sans), and the second hero photo was cropping through the building (`object-position` biased up).
- **Verified at 1440px and 780px:** `scrollWidth === clientWidth` (no horizontal overflow), both photos and both floating cards present and animated, 22 of 22 scroll reveals resolved, zero JS errors.

### 12. Landing Page Hero — Fixed Slideshow Flicker
- **Status:** Completed
- The hero was reworked by another process into a 4-photo CSS crossfade slideshow (`.hero-slideshow .slide`) between my last two turns. User reported it flickering.
- **Root cause:** each `.slide` animates `opacity` and `transform: scale(...)` together on a `background-image` div with no compositor-layer hint. Without one, browsers can fail to promote the element to a stable GPU layer and instead repaint the bitmap every animation frame — the classic, well-documented cause of visible flicker in exactly this CSS pattern (4 large photographic JPGs, animating simultaneously, crossfading in pairs).
- **Fix:** added `will-change: opacity, transform` and `backface-visibility: hidden` to `.hero-slideshow .slide`, and fused `translateZ(0)` into every keyframe's `transform` value (keyframes fully own the `transform` property once animating, so a GPU hint on the base rule alone isn't enough — it has to travel with each keyframe step).
- **Accessibility bug caught in the same code:** the `prefers-reduced-motion` block killed the old `.shot`/`.aurora` animations but never gated the new `.hero-slideshow .slide` animation at all — reduced-motion users still got the full looping crossfade. Fixed: the slideshow now stops and settles on one fully-visible photo under reduced motion, per the "resolves to a visible resting state" rule.
- **Preload added** for the first slide's image (`real_house2.jpg`) so the first paint doesn't pop in in.
- **Dead code removed** from the hero's script block: a pointer-parallax handler targeting `#heroMedia`/`.shot-main`/`.shot-sub` and a floating-card animator for `.fcard` — leftovers from the previous (stacked-photo) hero design, silently no-op against the new slideshow markup, but confusing for future edits. Scroll-reveal logic (still in use) left untouched.
- **Verified:** `will-change: opacity, transform` present on the slide elements via computed style, `scrollWidth === clientWidth` (no overflow), zero JS errors, all 4 slides still present in the DOM.

### 12. Landing Hero — Fixed the Flickering Slideshow
- **Status:** Completed
- The hero had been reworked (by a parallel edit) into a 4-photo CSS background-image crossfade (`.hero-slideshow .slide`). It flickered because each slide animates `opacity` **and** `transform: scale()` together on a `background-image` element with no compositor-layer hint — a classic trigger for the browser to repaint the bitmap every frame instead of compositing a stable GPU layer, which reads as flicker, made worse by four large JPGs stacked and animating at once.
- **Fix (`assets/tv-site.css`):**
  - Added `will-change: opacity, transform` + `backface-visibility: hidden` to `.hero-slideshow .slide`.
  - Fused `translateZ(0)` into every `@keyframes slideFade` step so the layer stays promoted for the whole animation, not just at rest.
  - The `prefers-reduced-motion` block never actually stopped this animation — added a rule that halts the loop and lands on one fully-visible photo (last slide in DOM order).
- **Fix (`index.html`):**
  - `<link rel="preload" as="image" href="assets/real_house2.jpg">` so the first slide is decoded before its first fade-in (no first-load pop).
  - Removed dead JS left from the previous hero design — a pointer-parallax handler for `#heroMedia`/`.shot-main`/`.shot-sub` and a `.fcard` entrance animator, none of which exist in the slideshow markup (silent no-ops, but misleading for future edits).
- **Verified:** `will-change` computes as `opacity, transform` on the slides, no JS errors, `scrollWidth === clientWidth` (no overflow), CSS braces balanced, JS parses. Flicker is a temporal render behaviour a single screenshot can't capture — the fix targets the documented cause of this exact symptom for this exact CSS pattern.

### 13. Landing Hero — Blank Images Fixed, Slideshow Replaced
- **Status:** Completed
- After the flicker fix the hero went fully blank (no photos). Two faults, both in the parallel-edited `.hero-slideshow`:
  1. **Malformed HTML** — a stray extra `</div>` left behind when the old `.hero-media` block was removed.
  2. The CSS-`background-image` slideshow (four absolutely-positioned divs, opacity + scale crossfade) simply would not paint its images in this environment — could not be reliably diagnosed through the flaky headless tooling.
- **Rebuilt the hero with real `<img>` elements** (`.hero-media` > four `.hero-photo` + `.hero-scrim`). `<img>` renders predictably with no stacking-context or layer-promotion surprises. Verified: `img.complete === true`, `naturalWidth 1200`, photo visible in screenshot, exactly one `.is-active` at rest, no JS errors, no real horizontal overflow.
- Crossfade is now a small JS class-toggle (`assets/…index.html`): one `.hero-photo` carries `.is-active` at a time on a 6s interval, pauses on a hidden tab, and is skipped entirely under `prefers-reduced-motion`. First image gets `fetchpriority="high"` + the existing `<link rel=preload>`; the rest are `loading="lazy"`.
- Removed all now-dead code: `@keyframes slideFade/shotIn/popIn/floatY/kenburns`, `.hero-slideshow`, `.slide`, `.slide-overlay`, `.shot*`, `.fcard*` rules, and the stale reduced-motion / responsive overrides that referenced them.
- Scrim gradient re-tuned so the photo reads vividly on the right while the headline sits on clean white.

### 14. Landing Hero — Rounded Panel, Left Dissolve, Readable Floating Text
- **Status:** Completed
- Reworked the hero photo per direct art-direction feedback:
  - **Rounded corners** on the photo panel (`border-radius` + inset from the hero edges).
  - **Right side fully clear** — removed the `.hero-scrim` white wash entirely; the photo reads at full vividness.
  - **Left edge dissolves** via `mask-image: linear-gradient(to right, transparent, #000 22%)` so the panel fades into the page behind the headline instead of ending on a hard vertical line.
  - **Words float over the photo** with a soft radial white halo (`.hero-copy::before`) + a light white `text-shadow` on the headline / lead / checkmarks, so everything stays readable without a visible box. Checkmark notes capped to wrap 2+1 so none trail onto the bright grass.
  - **Mobile (<960px):** the photo drops out from behind the text into its own rounded panel below the copy (flex `order`), halo and text-shadows removed — text sits on plain white.
- **Crossfade "not changing" fixed:** the JS had `if (… || reduce.matches) return`, so anyone with Windows "Animation effects" off (→ `prefers-reduced-motion: reduce`) got a frozen hero. A pure opacity crossfade has no movement, so it now runs for everyone (9s interval under reduced-motion, 5s otherwise). Verified the class-toggle + CSS opacity-transition mechanism cycles correctly via an isolated 3-image test (headless can't run the real 5s `setInterval` under virtual-time).
- Removed the leftover `.hero-scrim` div and its CSS.
- Verified: HTML tags balanced, JS parses, CSS braces balanced, no horizontal overflow at 1440px (`scrollWidth === clientWidth`), mobile stacks cleanly at 560px.

### 15. Error Methodology + Login Page (from the AIErrorHandler / login-form components)
- **Status:** Completed
- The integration task assumed React/shadcn/TS/Tailwind; this repo is Flutter + a static HTML/CSS/JS web prototype. Ported both component *patterns* into the existing system rather than converting the front-end.
- **Error methodology** — `AIErrorHandler` ported to `landing/assets/tv.css` (`.alert` component: icon + title + description + Retry + Dismiss; `.toast` for transient errors) + `landing/assets/tv-alerts.js` (`TVAlert.error(container, {...})`, `TVAlert.toast({...})`, and `data-alert` auto-wiring). Retry shows a spinner + "Retrying…" (`data-loading`) while its promise is pending — a direct port of the React `isRetrying` state — and clears the alert on success.
  - `dashboard.html`: overdue banner rebuilt on the `.alert` structure + dismissible; a "Refresh" button demonstrates the full error→Retry→success flow into `#alertSlot`.
  - `overdue.html`: banner rebuilt on the same structure.
- **Login page** — `landing/login.html`, modelled on the `login-form` reference: split layout (property photo left / form right), "Sign in" heading, Continue-with-Google, "or sign in with email" divider, email + password pill fields with leading icons + show/hide, remember-me + forgot-password, Sign in button, sign-up link. Branded green (not indigo), Inter, Tenant Vision logo. Auth CSS added to `tv-site.css` (`.auth*`). A failed sign-in is surfaced with the §4a error methodology (Retry re-attempts and navigates on success). Submit → `dashboard.html`.
  - `index.html` "Sign in" / "Open the web app" CTAs now route through `login.html`.
- **`landing/_react-reference/`** — the original `.tsx` files kept verbatim (+ shadcn `alert`/`button` primitives, `cn`, demos) with a README explaining the project mismatch and the full shadcn-CLI setup steps for if the web front-end is ever rebuilt in React.
- `landing/DESIGN_SYSTEM.md` updated with §4a (the error methodology) and the login page.
- **Verified:** HTML tags balanced on all changed pages, `tv-alerts.js` + login inline JS parse, `.alert` / `.toast` / warn+info variants render correctly (synchronous test), dashboard alert renders, login page fills the viewport with no overflow, CSS braces balanced.

### 16. Error Methodology — Switched to the Compact Inline Style (reference image)
- **Status:** Completed
- Per the follow-up image, errors are now a **one-line inline** treatment, not a card: octagon-alert icon + **bold `<Label>:`** + message, in destructive red (`.err` in `tv.css`). `.is-warn` / `.is-info` for tone. Retry / Dismiss only appear on a second line when supplied.
- `tv-alerts.js` rewritten around `.err`:
  - `TVAlert.error(container, { label, error, onRetry, onDismiss, variant })` → inline `.err`
  - `TVAlert.toast({...})` → same `.err` inside a light floating card, top-right
  - `TVAlert.field("#fieldId", "Email Error", "message" | false)` → new: inline `.field-err` under a form field, sets/clears `.has-error` on the input
  - Retry still shows the spinner + "Retrying…" (`data-loading`) while its promise is pending — the React `isRetrying` behaviour.
- Rewired: `dashboard.html` (overdue notice + refresh-error demo), `overdue.html` (outstanding notice), `login.html` (email/password field errors → `TVAlert.field` with "Email Error:" / "Password Error:" labels; auth failure → inline `.err` labelled "Sign-in Error" with Retry). Removed the old `.alert-*` card markup and the superseded `.field-error` rule.
- `DESIGN_SYSTEM.md` §4a and `_react-reference/README.md` updated to the inline style.
- **Verified** (synchronous render tests): the inline error matches the reference image exactly ("Email Error: This email address is already in use."), login field errors render with red border + labelled message, dashboard overdue notice renders inline amber, toast renders.

### 17. Error styling — fixed stale-cache render + simplified auth error
- The giant-octagon bug the user saw was a **stale browser cache** of `tv.css` (the `.err > svg{width:15px}` rule was new; the browser served an older file). Added `?v=20260910c` to every `tv*.css` / `tv*.js` link across all 8 landing pages so fresh assets are always fetched. Bump the version string when assets change.
- Simplified the login auth error to just the inline line (no Retry button, no Dismiss) — the user re-submits the form. `showAuthError` → `TVAlert.error("#authSlot", { label, error, onDismiss: false })`.
- The Retry-with-spinner flow stays only where there's no other way to retry (dashboard Refresh).

### 18. Capacity-First Property Creation & Derived Rent Dates
- **Status:** Completed (SOPs → schema → migration 0011 → web → Flutter → tools)

**The problem.** A property was created as an empty shell and the landlord then
hand-built every room, one modal at a time — eighteen trips for a three-floor
block of six units. And `rent_due_day` was a free-standing number defaulting to
1, so a tenant who moved in on the 14th was billed on the 1st: the app disagreed
with the tenancy it was describing. `lease_end_date` was a date the landlord had
to invent.

**Property types.** `houses.property_type` is one of `storey` (units across
several floors), `single` (one ground-level house of rooms) or `whole_house`
(the whole house let as one unit). The creation form asks for the type and the
rentable capacity, and `create_property_with_rooms()` provisions the house *and*
its vacant rooms in one atomic call. Capacity is carried as `units_per_floor`,
one count per floor, so an uneven building (4 on the ground, 6 above) is
expressible. Room numbering is deterministic: `101, 102, 201…` for storeys,
`Room 1…` for a single house, `Whole house` for one-unit lets.
- Any rentable space is a Room. That is the whole taxonomy.
- Capacity is a starting point, not a ceiling — rooms can still be added later,
  and `total_rooms` keeps following the rooms that actually exist (trigger 0006).

**Derived rent dates.** `rent_due_day` is now the day-of-month of `start_date`,
derived server-side in `assign_tenant` and held there by a new
`tenants_sync_due_day` trigger, so no write path can contradict the tenancy.
`p_rent_due_day` and `p_lease_end_date` were dropped from the RPC rather than
kept and ignored. Short months clamp to the last day via `effective_due_day()`
— without it a tenancy due on the 31st never counted February as payable at all.

**Paid-through replaces the lease end.** A tenancy runs for as long as it is paid
for, so the manual lease-end field is gone. `monthsPaid = floor(totalPaid /
monthlyRent)` (which already existed but was never surfaced) now drives a
`paidThrough` date = `start_date + monthsPaid` months. `lease_end_date` survives
only as the move-out stamp written by `vacate_tenant`. The dashboard's "Leases
ending soon" card became "Rent running out soon", counting from paid-through.

**Verified**
- `flutter analyze` — 0 issues.
- 16 JS and 13 Dart arithmetic checks agree case-for-case, including 31 Jan →
  28 Feb → 31 Mar → 30 Apr and the 13-month year rollover.
- `verify_rpc_contract.mjs` against the live project: 5 rooms provisioned from
  `[2,3]`, numbered `101,102,201,202,203`, all vacant; `rent_due_day` derived
  from the start date; active tenancies carry no end date.
- A headless-Chrome probe of both rewritten forms: 18/18, covering the uneven
  4+6+4 building and the 31st-of-the-month warning.

**Receipt-number collisions found here, fixed in §19 below.**

### 19. Receipt Numbers — Allocated, Not Guessed
- **Status:** Completed (migration 0012 + a fix to the seed in 0005)

Found while verifying §18; both defects predate it.

**The two bugs.**
1. `next_receipt_number()` (0007) was `security invoker`, so its
   `select max(...) from payments` ran as the caller and was filtered by the
   `payments_owner` policy to that landlord's own rows — while
   `payments_receipt_number_uniq` is a **global** unique index. Every landlord
   recording their first payment of the day computed `REC-<today>-0001` and
   collided with whoever got there first. The function counted what it could
   see; the constraint covered what it could not. Confirmed on the live data:
   today already held `0001` and `0002` from another landlord.
2. `seed_demo_data()` (0005) never stopped building receipt numbers from a
   random 4-digit suffix — the exact scheme 0007's own header describes
   abandoning. The clients were moved off it; the seed was missed.

**The fix.** Stop deriving the number by reading a table the caller can only
partly see, and stop deriving it randomly. `public.receipt_counters` holds one
row per day; allocation is a single `INSERT … ON CONFLICT DO UPDATE … RETURNING`,
so concurrent callers serialise on the row lock instead of both reading the same
maximum. `next_receipt_number()` is now `SECURITY DEFINER` — its owner holds
`BYPASSRLS`, so it sees every payment despite the `FORCE ROW LEVEL SECURITY` on
`payments`, which is the point: uniqueness is a global property and cannot be
judged from behind a per-landlord filter. It still checks each candidate against
`payments` before returning it, so a hand-inserted row cannot collide either.
A dated overload exists because seeded payments are historical — a receipt number
encodes the date of the payment, not the date the row was written.

**A bug in the fix, caught by testing it.** `lpad()` **truncates** a string
longer than its target width, so `lpad('10000', 4, '0')` is `'1000'` — the number
handed out one allocation earlier. Driving a test day across the ceiling gave
`9999 → 1000 → 1000`, two identical numbers. The suffix now grows a digit past
9999 instead (`9999 → 10000 → 10001`), and the backfill reads it open-ended
(`from 14`, `{4,}`) rather than as exactly four characters. This mattered on real
data: the old random scheme drew from 1000–9999, leaving several days already in
the 9900s. The same latent truncation was in 0007's version.

**Verified**
- `verify_rpc_contract.mjs` — **26/26**, including its own "5 receipts in a row,
  5 distinct numbers" check.
- `smoke_web.mjs` — **34/34**, seeding 3 properties / 17 rooms / 12 tenants /
  **185 payments** with no collision, every page rendering without console errors.
- Counter backfill: 73 counter days == 73 distinct receipt days, and no counter
  sits below its day's highest existing receipt.
- Rollover across 9999 re-tested after the fix.

### 20. Price Belongs to the Tenancy, Not the Building
- **Status:** Completed

The Add-property form asked for "Monthly rent per space" and "Deposit per
space", which stamped one figure onto every room it provisioned. That is wrong
for most buildings: a self-contained unit on the ground floor and a single room
upstairs are different products at different prices, so the single figure was
wrong for most of the rooms it touched. It was also redundant — `assign_tenant`
already overwrites `rooms.rent_amount` with the rent actually agreed, so the
number typed at creation was a placeholder waiting to be replaced.

Both fields are gone from both clients. Rooms are provisioned **unpriced**, and
rent is set where it is actually agreed: on the tenant, when the room is
assigned. Per-room prices remain editable on the Rooms page for advertising a
vacancy. `create_property_with_rooms` keeps `p_default_rent` /
`p_default_deposit` (both `default 0`) — no migration needed — but neither client
sends them.

**What `deposit_amount` is**, now written down in
`sop_house_room_management.md` §3.4 because the form never said: it is an
**asking price on the room, not money**. Neither it nor `rent_amount` is a
transaction and neither moves a balance. Money is always a row in `payments`,
recorded separately via `record_payment` and typed `deposit`. Setting a deposit
figure on a room therefore charges nobody.

**Known consequence:** a property's "rent value" roll-up sums
`rooms.rent_amount`, so a newly provisioned property reads 0 until its rooms are
priced or let. That is honest — nothing has been let and no price agreed.

**Verified:** `flutter analyze` 0 issues; `smoke_web.mjs` **35/35**, with a new
assertion that provisioned rooms come back unpriced.

### 21. The Receipt, Redesigned
- **Status:** Completed (web modal + print, Flutter modal + PDF + text fallback)

**What was wrong.** The old receipt stacked six filled, mostly green boxes and
said the same things repeatedly: the status appeared twice ("Payment Received ·
Settled in Full" and again "Status: Fully Settled · Verified"), the payment
method twice, the payment type twice, and the amount twice. A four-column table
with headers carried a single line item. It read as a form, not a document.

Two things in it were worse than merely redundant:
- **A painted-on barcode.** `||| | |||| || | ||| |||| | |||` was a hardcoded
  string of pipe characters — identical on every receipt, encoding nothing,
  scannable by nothing.
- **An invented security code.** `TV-SEC-<first 8 of the UUID>` alongside the
  words "Certified and securely recorded", implying a verification the system
  does not perform. Both are gone; a document should not claim more than it does.

**The conceptual fix.** The letterhead was the *software vendor's* logo. But a
receipt goes from a landlord to their tenant — a tenant receiving one branded by
their landlord's software has no idea who it is from. The issuer is now the
**property** (name and address), and Tenant Vision appears once, in the colophon,
as the system that recorded it. Same change in the PDF and the text fallback.

**The design.** Separation now comes from rules and whitespace rather than
filled boxes, and exactly one element is allowed to be loud: the amount, at
42px, with **the figure repeated in words** beneath it — standard on rent
receipts here, and the reason receipts have carried both for a century is that
a figure can be altered with a pen and words cannot. Every other fact is a quiet
row, stated once, and rows with no content are not rendered at all rather than
printing an empty label. A "PAID IN FULL" stamp and a signature rule close it.

**Two details worth recording:**
- The hero amount is set in **Inter, not the IBM Plex Mono** used elsewhere for
  figures. In a monospace face every glyph gets an identical cell, so the
  thousands comma floats mid-column and "280,000" reads as "280 , 000" — a
  serial number rather than money. Mono still owns the receipt number and the
  reference, which *are* identifiers.
- Testing caught "One shilling**s** only". Fixed; singular below two.

**Parity:** `amountInWords()` exists in `landing/assets/tv-actions.js` and
`lib/src/utils/amount_in_words.dart`, verified to agree word-for-word on nine
cases including the cents and the singular. Changing one without the other is a
defect, as with the billing arithmetic.

**Verified**
- 16 browser checks: the words logic (9 amounts), the sparse cash payment
  leaving no empty labelled rows, the absence of the fake barcode / security
  code / certification claim, and no overflow at 390px.
- Dart word-for-word parity: 9/9.
- Print view rendered via emulated print media — card chrome drops away, the
  brand rule and stamp survive a printer's "no background colours" default
  because they are drawn as borders and text, never as fills.
- `flutter analyze` 0 issues; `smoke_web.mjs` 35/35.

### 22. Room Cards — Two Bugs and a Contradiction
- **Status:** Completed

**The giant icons were a real bug, not a styling choice.** `U.icon()` emits
`<svg viewBox="0 0 24 24">` with **no width or height**, so an icon only has a
size if its container gives it one. Every other rule in `tv.css` does
(`.nav-item svg{width:18px}` and so on) — `.room-house` and the vacant
`.room-occupant` did not. Combined with the global `img,svg{max-width:100%}`,
both stretched to fill the card: a house outline and a check mark roughly 300px
tall, which is what pushed the rent and the tenant to the edges of a ~700px
card. Every icon rule in the rebuilt block now states a size, and a test asserts
no card icon exceeds 24px so this cannot come back silently.

**The card contradicted itself.** `PILL_TONE` in `tv-ui.js` maps `vacant` to the
**danger** tone, so the pill rendered it red — while the panel underneath drew
the same state in success green with a check mark. A tick means "done"; an empty
room is the one state on the page that costs the landlord money. The empty slot
is now quiet and dashed, and carries **"Add a tenant"** — the thing they would
actually want to do about it — wired to `TVActions.assignTenant`.

**Repetition and inconsistency removed:**
- The house name appeared **twice** (media tag, then `.room-house`). Now once.
- The floor was labelled two ways in the same grid — "Ground level" on one card,
  "Floor: Ground" on the next. Now one line: `House · Floor`.
- Room numbers arrive in two shapes because the two property types generate them
  differently (`101` for a storey block, `Room 1` for a single house). Side by
  side that read as sloppiness, so a bare number gets the word put back in front
  of it; anything already named is left as the landlord knows it.
- "Deposit: None" is no longer rendered at all when there is no deposit, and an
  unpriced room says "Not set" rather than "TZS 0".

**The property photo was wallpaper.** It belongs to the *property*, so every
room in one building carried the identical picture — two cards side by side
showing the same living room read as a duplication fault, and the photo band
made those cards taller than their photo-less neighbours, leaving a void in the
others. Demoted to a 38px thumbnail: still a marker for which building you are
looking at, fixed size, so a card with a photo and one without are the same
shape.

**Verified** (11 checks, in the real signed-in app against 17 seeded rooms):
largest card icon 16px; tallest card **267px, down from ~700px**; cards in the
same grid row equal height across 6 rows; the empty slot is dashed, unfilled and
offers the action; clicking it opens the assign dialog and does not leak through
to the card's own handler; no overflow at 390px; no console errors.
`smoke_web.mjs` 35/35.

### 23. Retry Was Broken Everywhere, and the Receipt Became a Till Slip
- **Status:** Completed

**The screenshots showed two errors, and the second was caused by the first.**
`TVUI.pageError()` opened with `host.innerHTML = ''`, where `host` is the page's
own `.page` / `.main` container. That destroyed every element the page's
`render()` was about to write into — `#pageSub`, `#greeting`, `#stats`, all of
it. Retry then loaded the data perfectly well and died on the first
`getElementById`, which is exactly the second screenshot:
`Cannot set properties of null (setting 'textContent')` at `dashboard.js:22`.
**Retry could never succeed on any page** — the error display had eaten the page
it was offering to redraw. It now keeps the skeleton from before the first
failure and restores it on the way out, guarded so a second failure cannot
overwrite the stash with the error markup itself.

**"JWT issued at future"** is neither an expiry nor a permissions problem, so it
fell past every branch of `friendly()` and reached the landlord as raw GoTrue
wording. It means the token was signed while the device's clock was ahead of the
server's. Measured at the time: local and Supabase agreed to within 2 seconds, so
the skew was transient and the stored session had simply gone sour. Now
translated to name the cause and the fix.

**The receipt became a thermal slip**, from a reference the user supplied.
- Torn top and bottom edges via a **CSS mask** — two 45° gradients cut a notch
  out of every tile and a third fills the body between them. Sharp at any width,
  no extra markup, and the drop-shadow follows the serrated silhouette because it
  sits on a wrapper (a mask clips a shadow drawn on the element it masks).
- Monospace ledger with **dot leaders** (a dotted bottom border on a flexible
  filler, raised to the baseline), dashed rules, a **double rule** above the
  total, faint thermal scan lines, and a rotated stamp.
- The amount stays in **Inter**, not the slip's mono: in a monospace face the
  thousands comma floats mid-cell and "280,000" reads as "280 , 000".

**The barcode is now real.** Code 128B, encoding the actual receipt number,
rendered as inline SVG. Verified by decoding it back the way a scanner does —
split into 11-module symbols, table lookup, check character `(104 + Σ i·value)
mod 103` — across five strings including the five-digit rollover: 12/12, with
the total module count matching the symbology exactly. The Flutter PDF prints the
same Code 128 from the same string via `pw.BarcodeWidget`, so both clients hand
over a slip that scans to the same number.

**Note on the supplied component:** it is React + Tailwind + shadcn + TypeScript;
this app is vanilla JS with hand-written CSS and no build step. It could not be
dropped into `/components/ui` — adopting it would have meant converting the web
app to React. The *design* was ported instead; none of its code is in the tree.

**Verified:** retry recovery 9/9 (forced failure, then Retry redraws 4 stat cards
and repopulates the subtitle); receipt 20/20 (words, sparse payment, nothing
invented, real barcode, 390px); barcode decode 12/12; `flutter analyze` 0 issues;
`smoke_web.mjs` 35/35. Assets bumped to `?v=20260916c`.

### 24. The Unsized-Icon Bug, Killed at the Source
- **Status:** Completed

The 400px picture glyph beside "Choose from house photos" was the **third**
sighting of one bug. `U.icon()` emits `<svg viewBox="0 0 24 24">` with no width
or height, so an icon only has a size if some CSS rule gives it one. The global
`img,svg{max-width:100%}` then lets an unsized one expand to fill its box. It
produced a ~300px house and a ~300px tick on the room cards (§22), and a ~400px
picture glyph here. Each time it was the same omission in a new place.

Patching the third instance would have guaranteed a fourth, so `U.icon()` now
emits `width="18" height="18"`. Those are presentation attributes, so every
stylesheet rule still wins — the existing ones run 13px to 24px and are
unaffected. They apply only where no rule existed at all, which is exactly where
things used to blow up. Verified across the dialog and the room grid: largest
icon 16px, and both suites still pass.

**The photo URL field is gone.** Asking a landlord to paste `assets/real_house.jpg`
is asking them to know something about the filesystem. The preset picker is the
control now and owns the chosen value in a closure, rather than writing it into
a text input that had to exist to be read back.

**A photo is chosen for them.** `autoPhotoUrl()` steps through the presets by how
many properties already exist, so consecutive properties do not all come out
wearing the same picture. It is selected *visibly* when the dialog opens rather
than substituted silently at submit — what the landlord sees is what they get —
and "No photo" remains as a deliberate opt-out that is respected. Editing an
existing property keeps whatever it already wears; a photo picked on purpose is
never swapped underneath them.

The picker is anchored under the address rather than trailing the dialog, since
a photo is part of how a landlord recognises a property.

**Verified:** picker 7/7 (icon sizes, URL field gone, pre-selection is a real
photo, opt-out respected); room cards 11/11 unchanged; `smoke_web.mjs` 35/35.
Assets bumped to `?v=20260916d`.

### 25. A Plans Page, Because "See plans" Should Open the Plans
- **Status:** Completed

The sidebar promo's button pointed at `settings.html#plan` — a single card in
the middle of the account screen that showed your current limits and nothing to
compare them against. A button labelled "See plans" should open the plans.

**New page:** `landing/plans.html` + `assets/pages/plans.js`, on the normal app
shell. It shows all four plans, marks the one you are on, and prints live usage
against that plan's limits with a warning when you are at the ceiling. The
current plan takes the visual emphasis over the one we would like to sell — a
landlord opening this page is orienting first and shopping second — and the
current card is deliberately *not* a button, since styling it as a disabled one
only invites the click.

**One price list.** The limits and prices were a `var PLANS` inside
`pages/settings.js` while the same figures were typed by hand into the marketing
section of `index.html`. Two copies of a price list is one copy too many, so
they moved to `window.TV_PLANS` in `tv-config.js`; settings.js now reduces that
list into its keyed lookup. A test asserts the page prints 0 / 10,000 / 25,000 /
50,000 — the config figures — so a future edit in one place cannot quietly
disagree with the other.

**Nothing pretends to take money.** Online payment is not switched on, which the
settings card already admitted in passing. There is no checkout to send anyone
to, so every plan opens a prefilled support request instead — the same route
settings recommended, minus making the landlord compose the message. `choose()`
is the single place to change the day a gateway is wired up. Tests assert no
"pay now"/checkout wording exists and that the page discloses payment is
unavailable.

Settings' plan card now links here rather than to support: that card says where
you stand, this page says what the alternatives are.

**Also fixed:** `TV_CONFIG.APP_VERSION` still read `20260914d` while the asset
links had moved on twice. Its own comment says to bump it alongside them.

**Verified:** plans page 12/12 (button target, four cards, exactly one current,
three change buttons, live usage, prices match config, no checkout wording, no
console errors, no overflow at 390px). `plans.html` added to the smoke walk:
**37/37**, up from 35.

### 26. Pesapal, Made to Work for Both Apps
- **Status:** Completed (sandbox, subscription plans)

**What was there.** A Next.js app (`landing-next/`) nobody runs held a complete
Pesapal client — and could not have taken a payment. `NEXT_PUBLIC_APP_URL` was
`localhost:3000` while `PESAPAL_ENV` was `live`, so it registered an IPN URL
Pesapal's servers cannot reach: a customer could have paid real money and
nothing would ever have been confirmed. Its checkout also took `amount` and
`user_id` straight from the request body — Enterprise for one shilling, bought
for a hardcoded zero UUID that fails the FK. The table had 0 rows; nothing had
ever gone through.

**Where it lives now.** Two **Supabase Edge Functions**, so the vanilla web app
and the Flutter APK share one backend and the IPN gets a permanent public HTTPS
URL with no new hosting. Neither client can hold a Pesapal secret — a browser
bundle is readable in the network tab and an APK is a zip.

**The two things never taken from a client**
- *Who they are* — the user id comes from the caller's JWT.
- *What it costs* — the amount is read from the new `public.plans` table.
  Display copies in `tv-config.js` and the Flutter screen decide what a card
  looks like; this table decides what is charged.

**Three bugs the tests caught, not review**
1. `GetTransactionStatus` answers **200 with an error body** ("Pending Payment")
   for an unpaid order. Throwing on it made the IPN return 500 for the most
   ordinary outcome there is, so Pesapal would have retried forever. Transport
   failures now throw; business statuses are read.
2. Then matching the prose marked unpaid orders `failed` — "Invalid order id"
   contains "invalid". Now keyed on the documented `status_code`
   (1/2/3/0), so an order stays `pending` while the customer types their PIN.
3. The browser could not call the checkout at all: with the gateway's
   `verify_jwt` on, Supabase answers the CORS **preflight** with a 401 carrying
   no CORS headers, and supabase-js reports only "Failed to send a request to
   the Edge Function". The gateway check is off and the JWT is verified in code
   instead — anonymous callers still get 401, which a test asserts. The allowed
   headers are echoed from the request rather than listed, so an SDK upgrade
   cannot silently break it again.

**Honest by construction:** arriving back from Pesapal is not proof of payment.
`payment-return.html` and the Flutter sheet watch the order row and report what
the IPN wrote; the plan is granted whether or not anyone returns. The IPN
verifies with Pesapal, compares the amount, is idempotent via `confirmed_at`,
and extends an early renewal from the existing end date rather than today.

**Verified**
- `tools/verify_payments.mjs` — **15/15** against the live sandbox, including
  buying Enterprise for 1 (charged 50,000), anonymous refused, Free unbuyable,
  and a forged IPN granting nothing.
- Browser end-to-end — **18/18**: real checkout, lands on cybqa.pesapal.com, and
  the order recorded at 250,000 against the real user id.
- `flutter analyze` 0 issues; **APK builds**; `smoke_web.mjs` **39/39** with
  `plans.html` and `payment-return.html` added to the walk.

**Still to do before real money:** set live credentials and `PESAPAL_ENV=live`,
point `SITE_URL` at the deployed site, redeploy. See
`architecture/sop_payment_procedures.md` §6.

### 27. Grok Reviewed the Payment Code and Found a Real Hole
- **Status:** Completed

The user asked for Grok. It *is* installed — `C:\Users\LENOVO\.grok\bin\grok.exe`,
in a hidden `.grok` directory that is not on this session's PATH. An earlier
search reported it missing because it only looked one level deep; that was wrong.
`grok -p "<prompt>"` is a headless single-turn mode, which makes it usable as a
consultant without letting it loose on the repo.

It was given both edge functions and asked, adversarially, whether anyone could
get a paid plan without paying. It found two things, **both real**.

**1. CRITICAL — the payment system was optional.**
`profiles_update_own` (migration 0004) is row-level and says nothing about
columns. `plan_type`, `subscription_status`, `billing_period` and
`subscription_end_date` live on that row. So one request with an ordinary user
token was a free Enterprise plan:

```
PATCH /rest/v1/profiles?id=eq.<own uid>   Authorization: Bearer <user jwt>
{"plan_type":"enterprise","subscription_status":"active", ...}
```

Confirmed by running it: a throwaway account went free → enterprise, HTTP 200,
Pesapal never called. This predates the payment work — the hole has been open
since 0004; the payment work is simply what gave it something to steal.

Fixed in **migration 0015** with column-level `GRANT`s, which are the half RLS
cannot express: the grant decides which columns `authenticated` may write, the
policy still decides which row. Re-ran the exploit: **403**. Name, phone, region,
language, photo and notifications still edit fine. Any profile row carrying a
paid plan with no completed order behind it is reset to free by the migration.

**2. The `confirmed_at` "lock" was not a lock.**
`UPDATE … WHERE confirmed_at IS NULL` matching zero rows is not an error in
PostgREST, so a concurrent notification that *lost* the race sailed past the
error check and granted the plan anyway — N notifications for one payment added
N months, and Pesapal retries whenever a notification is slow. The claim now uses
`.select()` and proceeds only if a row comes back. The subscription end date is
also read *after* the claim, so two different orders confirming at once cannot
both extend from the same stale starting point.

Both rules are written up in `sop_payment_procedures.md` §6.8–6.9 so they are not
re-broken, and `tools/verify_payments.mjs` now asserts each billing column is
refused while ordinary profile editing still works.

**Verified:** `verify_payments.mjs` **21/21** (up from 15); `smoke_web.mjs`
**39/39**; `flutter analyze` 0 issues.

**Note on a false alarm:** midway through, the smoke suite reported 2/4 and
`flutter analyze` died with a Dart VM dump. Neither was a regression — the shell
could not fork ("Resource temporarily unavailable"), because ~15 headless Chrome
instances from this session's tests had exhausted process resources. After
killing them both suites passed again. Worth remembering before chasing a
phantom bug.

### 28. The Sandbox Was Kenyan — and an IPN Cache Bug It Exposed
- **Status:** Completed

The Pesapal checkout demanded a `+254` number and quoted **KES 480** for an order
submitted as **TZS 10,000**. Nothing in our code did that: the public sandbox
credentials belong to Pesapal's *Kenyan* demo merchant ("Development Work-KE"),
and the merchant account decides the country, the rails and the settlement
currency. Confirmed by asking Pesapal what it had recorded — 10,000 TZS came back
as 480, converted at roughly 20.8 TZS to the KES.

Pesapal publishes demo keys **per country**. Switched the sandbox to the
**Tanzania** merchant, and the same order now records `currency: TZS,
amount: 10000` — shillings preserved, and the checkout offers Tanzanian rails.

**The bug that switching exposed.** `gateway_ipn` cached the registered IPN id
under `(provider, environment, url)` — one key too few, because an `ipn_id`
belongs to a **merchant account**, not to an environment. Two merchants can both
be "pesapal / sandbox" on the same listener URL and are issued different ids, so
the cache would have handed the Tanzanian account an id registered by the Kenyan
one. Migration 0016 adds `consumer_key_ref` (a SHA-256 prefix of the consumer
key — never the key itself) to the primary key, and drops the unattributable
legacy rows so they are simply re-registered.

**Also noted, not changed:** the live Pesapal dashboard ("tronics", TZ, regulated
by the Bank of Tanzania — so the live account *is* Tanzanian) still carries an
IPN listener pointing at `http://localhost:3000/api/pesapal/ipn`, left over from
the `landing-next` attempt. It is unreachable and unused; the checkout function
registers its own listener. Harmless, but worth deleting in the dashboard.

**Verified:** `verify_payments.mjs` **21/21** against the Tanzanian merchant;
TZS confirmed end to end; `smoke_web.mjs` 39/39.

### 29. Launch Hardening — The Rules the Database Keeps on Its Own
- **Status:** Code and documentation complete. Migrations 0023–0025 are written
  but **not applied**, and the edge functions are **not redeployed** (14 Nov 2026).

**Why.** The app is about to take sign-ups from strangers. Until now a good
number of its rules lived in the clients, or nowhere. A rule only the browser
checks is a suggestion to anyone holding the public key and a user token, and the
web app and the Flutter app each had to remember every one of them. This pass
moved them into the database, where both clients meet the same answer. Refusals
now read `CODE: plain sentence` (`PLAN_LIMIT`, `HAS_HISTORY`, `INVALID`,
`TOO_MANY`, `SMS_QUOTA`, `SMS_PLAN`, `SMS_NUMBER`, `SMS_OFF`, `PAYMENTS_OFF`), so
a client can tell a plan limit from a typo without parsing prose. Both clients
keep the code and show only the sentence (`TVData.errorInfo()`,
`lib/src/utils/app_errors.dart`).

**What was found**, each confirmed in the code before it was changed:
- *Money.* A deposit counted as rent: a 300,000 deposit made a tenant look a
  month ahead. A vacated tenant's "balance on exit" grew by a month's rent every
  month, forever. A tenancy starting on the 29th–31st could not be created at
  all: 0011 derives the due day from the start date, but 0001's check still
  allowed only 1–28. A tenant months in arrears with no payment rows read
  "Payment Pending". The Android app's move-in credit gave two months for one
  whenever a tenancy started after the 1st. Rooms are provisioned unpriced, so
  the tenant form arrived pre-filled with 0 and `assign_tenant` took it: a
  tenancy at TZS 0 is never overdue and texts the tenant "rent is TZS 0".
- *Properties.* "Delete property" cascaded through tenants to payments and
  silently destroyed every receipt ever issued there. Plan limits were displayed
  and enforced nowhere, and nothing read `subscription_end_date`, so a paid plan
  never ran out. `units_per_floor => '{100000}'` provisioned a hundred thousand
  rooms in one transaction.
- *Receipts.* Numbered by the server's UTC write date, so a payment taken at
  01:30 in Dar es Salaam carried yesterday's date. The stamp said "PAID IN FULL"
  on part payments. A receipt reprinted after move-out read "Room —".
- *Utilities.* Two people marking two tenants paid overwrote each other.
  "October" was sometimes the 1st and sometimes the 17th. A 100,000 bill between
  three tenants was saved as 99,999.
- *Subscriptions.* A sandbox payment, test money anyone can make, granted a real
  plan. Confirmation took two round trips, so a failed second write left a
  customer paid and not upgraded, two orders could extend from the same date, and
  `setMonth()` turned 31 January + 1 month into 3 March. `azampay-callback`
  granted when AzamPay's inquiry "could not tell". `azampay-checkout` would make
  any Tanzanian handset ring as often as a signed-in caller liked. The 0013
  insert policy let a user file their own orders, at any price, even marked
  completed. Pesapal's `return_url` was an open redirect.
- *SMS.* Any free, auto-confirmed account could switch SMS on and text any
  number, in any words, as often as it liked: an open relay paid for by us.
  `seed_sms_defaults` was callable with the public key and `sweep_rent_sms` by
  any signed-in user. The queue had been filling since 0020 with no gateway, so
  switching Mmoja on would have delivered weeks-old "rent is due today" texts,
  some to sample tenants whose numbers look real.
- *Platform.* Postgres grants `EXECUTE` to `PUBLIC` and Supabase to `anon` and
  `authenticated`, so every helper and trigger function was callable at
  `/rest/v1/rpc`. The avatars policy let the public key list the bucket and
  collect every user id. `apply_migrations.mjs` re-ran any changed file, and
  re-running 0014 switches online purchasing back on.

**What changed**
- *Rent maths, identical in the web app, the Flutter app and every SMS.* Only
  completed `rent` payments count; deposits and other payments are totalled
  separately. An ended tenancy stops accruing the day before `lease_end_date`.
  The legacy `rent_settled_through` credit is the due dates up to the day after
  it, minus one. The due day is the start date's day, 1–31, clamped to the end of
  the month. The badge checks the balance first. Rent must be above zero
  (`tenants_rent_positive`), and both clients lock it once rent has been paid: to
  change it, vacate and re-assign. `tv-data.js`, `tenant.dart` and the new
  `sms_rent_state()` (0024) carry the same rules. See `sop_rental_billing.md` §2–§4.
- *Properties.* `effective_plan()` decides which plan counts: a paid plan only
  while `subscription_end_date` is in the future. `houses_plan_limit` and
  `rooms_plan_limit` enforce Free 1/5, Basic 3/15, Pro 10/60 and Enterprise
  unlimited from `public.plans`, leaving archived houses out, with "Load sample
  data" exempt for its own transaction. `create_property_with_rooms` refuses
  more than 50 floors, 200 spaces a floor or 2,000 a call. A property with
  tenants or payments cannot be deleted (`HAS_HISTORY`); it is archived
  (`archive_property` / `restore_property`, 0018), which takes it out of every
  list and count while history keeps resolving its property and room. Linked
  rows must agree: a tenant's room is in its property, a payment's property and
  room are its tenant's. See `sop_house_room_management.md` §3.5 and §7.
- *Plans and payments.* Online payment is off at launch: `is_purchasable = false`
  on every paid plan, `TV_CONFIG.PAYMENTS_ENABLED = false`, and the Flutter
  `PAYMENTS_ENABLED` define off. Every upgrade becomes "Contact us to upgrade",
  and the owner grants plans by hand with
  `select public.admin_grant_plan('email', 'pro', 1, 'note');`, which files a
  `manual` order. `billing_housekeeping()` runs daily at 00:05 EAT: lapsed plans
  go back to Free, orders pending for a day are closed. The gateway code stays,
  hardened: `open_subscription_order()` (3 pending per landlord and 3 pushes per
  phone in any 30 minutes, then `TOO_MANY`); `confirm_subscription_order()` (live
  orders only unless `ALLOW_SANDBOX_GRANTS`, amount and reference checked, order
  and plan in one transaction, on the Dar es Salaam calendar);
  `azampay-callback` failing closed without its secret and comparing it in
  constant time; and `REVIEW MANUALLY` / `REVERSED` / `PAID AFTER CLOSE` notes
  for a person. See `sop_payment_procedures.md` §6.
- *Receipts.* Numbered by trigger from `payment_date` in Dar es Salaam. A
  mistaken payment is voided (status `cancelled`, number kept), never deleted. The
  stamp reads "Payment received", and the receipt names the payment's own
  property and room. See `sop_payment_procedures.md` §3 and §5.
- *Utilities.* Equal (floor, spare shillings one each to the first tenants in
  natural room order), fixed (`default_amount` each), custom and opt-in splits,
  in whole shillings, every share above zero and summing to the total; one bill
  per type per month, filed under the 1st; `set_utility_share_paid()` flips one
  flag at a time; only tenants who lived there that month; "Text tenants their
  share" sends the new `utility_bill` kind. The legacy `public.utilities` table
  is marked unused. See `sop_rental_billing.md` §5.
- *SMS.* Every message passes `sms_queue_internal()`: quotas per plan (30 / 150
  / 600 / 3,000 a month, reset on the 1st in Dar es Salaam; 15 / 50 / 200 / 1,000
  per rolling 24 hours; a message counts once however many parts it has;
  skipped and failed messages do not count), a service-wide cap and an
  `sms_enabled` kill switch in `public.app_settings`, Tanzanian mobiles only, the
  standard wording and no announcements on Free, sample tenants never texted,
  and a `skipped` row with its reason whenever an automatic text is blocked. The
  sweep reminds nobody who has prepaid and fires due days 29–31 on the last day
  of a short month; no receipt text goes out for a payment back-dated more than
  3 days. `sms-dispatch` needs a bearer key and `sms-dlr` its secret;
  `claim_sms_batch()` claims oldest first, with a reaper and a 24-hour expiry;
  the old backlog was expired. See `sop_rental_billing.md` §6.
- *Hosting and tools.* The web app ships as a static site on the Cloudflare Pages
  free tier: `tools/build_site.mjs` builds `dist/` with a hash-based CSP,
  `404.html`, `robots.txt` and `sitemap.xml`, and refuses a broken link.
  supabase-js 2.116.0 is vendored in `landing/assets/vendor/`. Privacy, terms and
  refund pages exist with `[[placeholders]]`. `apply_migrations.mjs` gained
  `--check` and `--reapply`, and no longer re-runs a changed file unless it is
  named. `backup_data.mjs` is new. See `tools/README.md` and `DEPLOY.md`.
- *Grants.* 0023 and 0024 settle every function's `EXECUTE` explicitly: the
  public key can call none of them, the client RPCs only `authenticated`, and
  the operator functions (`admin_grant_plan`, `billing_housekeeping`) not even
  the service role.

**Verified** (in this write-up, without touching the live project)
- The three SOPs, `gemini.md` and `tools/README.md` were written from the code,
  not from the brief: 0023–0025, the seven edge functions, `tv-data.js`,
  `tv-actions.js`, `utilities.js`, `tenant.dart` and the tools.
  `sms_rent_state()` was read side by side with `tv-data.js` and `tenant.dart`:
  the same rent-only sum, accrual end, legacy credit and month-end clamp.
- 32 checks run against the real `tv-data.js` and `utilities.js` in a Node
  sandbox: **32/32**. They cover the 31 January → 28 February clamp, rent-only
  totals, a void counting for nothing, the legacy credit, the day-before-move-out
  accrual, the badge order, 3 months from 31 January = 30 April, `effectivePlan`,
  code stripping, 100,000 ÷ 3 = 33,334 + 33,333 + 33,333, natural room order,
  whole shillings, the fixed and custom totals, the 1st-of-month value and
  "lived there that month".
- `node --check` on all 43 scripts under `tools/` and `landing/assets/`: no syntax
  errors. All 14 JSON schemas in `gemini.md` parse.

**Not verified yet.** Nothing in 0023–0025 has run against the live database, so
the triggers, quotas, grants and the cron job have been read, not exercised. The
edge functions are not redeployed, the suites were not re-run here, and `dist/`
has not been built for the real domain.

**Found while documenting** (code untouched, left for a follow-up)
- The rent lock is client-side only: no trigger refuses a direct rent change.
- "Void, never delete" is held by the clients too: the `payments_owner` policy
  still lets an owner `DELETE` through the API, and `TVData.deletePayment` is
  still exported, though nothing calls it.
- Whole-shilling utility shares are the clients' rule; the database accepts two
  decimals.
- `verify_supabase_link.mjs`, `verify_rpc_contract.mjs` and
  `verify_seed_guard.mjs` now assert the launch rules, so they pass only once
  0023–0025 are applied. `smoke_web.mjs` §5 adds a property after loading sample
  data on a Free account, which the plan limit now refuses by design;
  `verify_payments.mjs` and `verify_azampay.mjs` need a staging project; and
  `verify_sms.mjs` must not run against production until it is updated. Details
  in `tools/README.md`.

**Still to do before launch**
1. A new `SUPABASE_ACCESS_TOKEN` in `.env` (the current one answers 401,
   `DEPLOY.md` §d1). Then `node tools/backup_data.mjs`, and apply 0023 → 0024 → 0025
   (`apply_migrations.mjs --check`, `--dry-run`, then a plain run). Watch for the
   NOTICE that duplicate utility bills kept `utility_bills_type_month_uniq` from
   being built.
2. Once, in the SQL editor: `select public.billing_housekeeping();`, then
   re-grant any genuine paid plan with `admin_grant_plan()`.
3. Straight after, `node tools/deploy_functions.mjs` (the new functions call
   0024 and 0025), `--list` to check `verify_jwt`, and `node tools/_sms_vault.mjs`.
4. Set `SITE_URL` to the https domain and run
   `node tools/configure_auth.mjs --recovery-template`; then
   `verify_supabase_link.mjs`, `verify_rpc_contract.mjs` and
   `verify_seed_guard.mjs`, all before `--confirm-email on` (which waits for SMTP).
5. `node tools/build_site.mjs --site=https://<domain>`, preview with
   `node tools/serve_web.mjs --dist`, and upload `dist/` to Pages.
6. Update `smoke_web.mjs`, `verify_sms.mjs` and the two payment verifiers for
   the launch rules, and run the smoke test against the live site.
7. The owner's steps outside the code, walked through in `DEPLOY.md`: the domain
   on Cloudflare Pages; custom SMTP for the auth emails; the Mmoja account, the
   approved sender ID `TENANCY` and a `MMOJA_DLR_SECRET`; the legal pages'
   `[[LEGAL NAME]]`, `[[REGISTERED ADDRESS]]`, `[[TIN]]`, `[[CONTACT EMAIL]]`,
   `[[EFFECTIVE DATE]]` and `[[PDPC REGISTRATION NUMBER]]`; `SUPPORT_EMAIL` and
   `SUPPORT_WHATSAPP` in `tv-config.js`, which its own comment asks to move to a
   mailbox on the product's domain and a WhatsApp Business number; optionally
   Turnstile and Google sign-in; a weekly `backup_data.mjs`, since the Supabase
   Free plan keeps no backups; and, when AzamPay live access arrives, the three
   switches in `sop_payment_procedures.md` §6.11.
