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
