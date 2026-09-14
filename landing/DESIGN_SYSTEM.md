# Tenant Vision — Web Design System

The rulebook for every **new page**. Two shared files carry the whole system:

| File | Role |
| :--- | :--- |
| `assets/tv.css` | All styling. Tokens, shell, cards, tables, pills, drawer. |
| `assets/tv-shell.js` | Injects the sidebar + topbar. Nav lives here in one place. |

**Never fork styles into a page.** If a page needs something new, add it to `tv.css`
so every other page gets it too.

---

## 1. The colour ring — 60 / 30 / 10

| Share | Role | Where it appears |
| :--- | :--- | :--- |
| **60%** | Neutral | White card surfaces (`--surface`) on a near-white app ground (`--app-bg #F6F8F7`) |
| **30%** | Brand green | Sidebar wash (`--sidebar-bg #F1F7F4`), active nav pill, primary buttons, stat icons, table header row, links, hover tints |
| **10%** | Semantic | Amber / red / blue / grey — **status only**, never decoration |

Brand primary is `--green-700 #0F766E`, taken from the logo. Semantic colours are
reserved: never reuse red or amber to make something look interesting.

## 2. Typography

- **Inter** — all UI text. 14px base.
- **IBM Plex Mono** — IDs, money, phone numbers, any figure that lines up in a
  column. Pair with `.num` (adds `tabular-nums`) so digits align.
- Scale: h1 26px / h2 17px / h3 15px / body 14px / micro-labels 10.5px uppercase
  with `.09em` letter-spacing.

## 3. Page skeleton

Copy this for a new page. The shell script fills in the sidebar and topbar.

```html
<body data-page="payments" data-title="Payments" data-section="Money">
<a class="skip" href="#main">Skip to content</a>
<div class="app">
  <main class="main" id="main">
    <div class="page">
      <!-- your content -->
    </div>
  </main>
</div>
<script src="assets/tv-shell.js"></script>
</body>
```

- `data-page` — must match an `id` in the `NAV` array in `tv-shell.js`; it sets
  the active nav item.
- `data-title` / `data-section` — fill the topbar breadcrumb.

To add a page to the nav, add one entry to `NAV` in `tv-shell.js`. Nothing else.

## 4. Component vocabulary

| Need | Markup |
| :--- | :--- |
| Page title block | `.page-head` > `.eyebrow` + `h1` + `.sub` + `.actions` |
| KPI row | `.stats` > `.stat` (add `.is-ok` / `.is-warn` / `.is-danger`) |
| Panel | `.card` > `.card-head` + (`.card-body` \| `.table-wrap` \| `.list`) + `.card-foot` |
| Data table | `.table-wrap` > `table.tv`; add `.compact` to the wrap in narrow columns |
| Status | `.pill` + `.ok` / `.warn` / `.danger` / `.info` / `.neutral` / `.brand`; add `.plain` to drop the dot |
| Person cell | `.person` > `.pa` (initials) + `.pn` > `b` + `span` |
| Occupancy bar | `.prog` > `.track` > `i` + `.pct` |
| Error / notice | `.err` (see §4a) — every failure and notice uses this |
| Transient error | `TVAlert.toast({...})` — top-right, same look |
| Side panel | `.drawer#tvDrawer`; open with `data-drawer`, close with `data-drawer-close` |
| Two-column page | `.grid-main` (wide left + rail right) or `.grid-2` |

### 4a. The error methodology (`.err` + `assets/tv-alerts.js`)

Ported from the `AIErrorHandler` React component (`_react-reference/`). **Every**
failure or notice the app shows — a failed data refresh, a save that didn't
persist, an overdue notice, a login failure — uses this one look:

```
 (!)  Email Error:  This email address is already in use.
```

an octagon-alert icon, a **bold `<Label>:`**, then the message, on one line, no
card. Retry / Dismiss appear on a second line only when supplied.

```html
<!-- write it, add data-err so tv-alerts.js wires the buttons -->
<div class="err" data-err>              <!-- .is-warn / .is-info for tone -->
  <svg viewBox="0 0 24 24" …>…</svg>
  <div class="err-text">
    <b>Label:</b> message text
    <div class="err-actions">
      <button class="btn btn-danger btn-sm" data-retry><svg/><span>Retry</span></button>
      <button class="err-link" data-x>Dismiss</button>
    </div>
  </div>
</div>
<script>document.querySelector('.err').__onRetry = () => fetchAgain();</script>
```

```js
// or create it at a call site
TVAlert.error("#alertSlot", {
  label: "Refresh Error",
  error: err,                     // string | Error
  onRetry: () => reload(),        // may return a promise; clears on resolve
  onDismiss: () => {},            // omit / pass false to drop the Dismiss link
  variant: "warn" | "info",       // optional; default is destructive red
});
TVAlert.toast({ label, error, onRetry });         // transient, floats top-right
TVAlert.field("#emailField", "Email Error", msg); // inline error under a form field
TVAlert.field("#emailField", "Email Error", false); // …or clear it
```

Retry matches the React `isRetrying` state: the button shows a spinner +
"Retrying…" (`data-loading="true"`) while `onRetry`'s promise is pending, then
the error clears on success or restores "Retry" on failure.

Pages load `<script src="assets/tv-alerts.js" defer></script>` and put
`<div id="alertSlot"></div>` where errors should appear (below the page head).
`TVAlert.field` expects the field wrapper to be `<div class="field" id="…">`
containing a `.field-input`.

## 5. Table rules

- Money and IDs use `class="num"` / `class="id"` — monospace and tabular.
- Primary cell: `<td class="strong"><span class="t">Title</span><span class="s">Subtitle</span></td>`
  — the title never wraps, the subtitle ellipses.
- Every table sits inside `.table-wrap` so it scrolls **inside its card**. The page
  body must never scroll sideways.
- Header row count must equal every body row's cell count.

## 6. Non-negotiables

1. **No charts.** The reference dashboards carry meaning with stat cards, tables,
   status pills and thin progress bars. Keep it that way.
2. **Logos are used as supplied and never regenerated.**
   - `assets/logo_wordmark.png` — horizontal lockup, sidebar brand slot.
   - `assets/logo_icon.png` — square icon, favicon and tight slots.
   - Both are transparent PNGs. Their gradient runs navy → teal → mint, so they
     only read correctly on a **light** surface. Never place them on a dark panel.
3. **Light theme only.** The design commits to the light SaaS aesthetic; `tv.css`
   sets `color-scheme: light` and paints every background explicitly.
4. **Figures must agree across pages.** Overdue totals, tenant counts and balances
   appear on several screens — change one, change them all.
5. Icons are monoline SVG on a 24px grid, `stroke-width` 1.7–2, sized 16–20px.
   No emoji as icons.
6. Every interactive control needs a visible focus state (`tv.css` handles it) and
   an `aria-label` when it is icon-only.

## 7. Current pages

| Page | File | Nav id |
| :--- | :--- | :--- |
| Dashboard | `dashboard.html` | `dashboard` |
| Properties | `properties.html` | `properties` |
| Rooms | `rooms.html` | `rooms` |
| Tenants | `tenants.html` | `tenants` |
| Payments | `payments.html` | `payments` |
| Overdue | `overdue.html` | `overdue` |
| Sign in | `login.html` | — (no shell; split photo + form) |

`index.html` is the public marketing page and deliberately sits outside the app
shell — it has its own hero treatment. `login.html` also has no sidebar/topbar;
it uses the `AUTH` section of `tv-site.css` and routes to `dashboard.html` on
success. A failed sign-in is surfaced with the §4a error methodology.

## 8. Data grounding

Content mirrors the real schema in `gemini.md` and the Flutter screens in
`lib/src/screens/`:

- Currency is **TZS**; receipts are numbered `REC-YYYYMMDD-XXXX`.
- Payment methods come from the `PaymentMethod` enum: cash, M-Pesa, TigoPesa,
  Airtel Money, bank transfer, Pesapal, Stripe.
- Room status: vacant / occupied / maintenance / reserved.
- Tenant status: active / overdue / grace_period / vacated / evicted.
- Payment status: initiated / pending / completed / failed / cancelled.

Sample rows are illustrative placeholders, not real tenant records.
