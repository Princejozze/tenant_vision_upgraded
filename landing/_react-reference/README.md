# React reference bundle — NOT wired into this project

## Why this folder exists

The integration task assumed a **React + shadcn + TypeScript + Tailwind** codebase.
This project is not that:

- The app is **Flutter** (`../../pubspec.yaml`, `../../lib/*.dart`).
- The web front-end (`../`) is **static HTML + hand-written CSS tokens + vanilla JS**.
- There is no `package.json`, no `components.json`, no `/components/ui`, no Tailwind,
  no TypeScript.

So the two components could not be dropped into `/components/ui` and `npm install`ed
as-is. Instead, **both patterns were ported into the existing system**:

| Reference component | Ported to |
|---|---|
| `ai-error-handler.tsx` | `../assets/tv.css` (`.err`, `.toast`, `.field-err`) + `../assets/tv-alerts.js` (`TVAlert.error` / `.toast` / `.field`). Rendered as a compact **inline** error (icon + bold `Label:` + message) per the follow-up, not the boxed card. Live on `../dashboard.html`, `../overdue.html`, `../login.html`. |
| `login-form.tsx` | `../login.html` + the `AUTH` section of `../assets/tv-site.css`. |

The `.tsx` files here are kept **verbatim** (plus the shadcn primitives they import)
so nothing is lost if the web front-end is ever rebuilt in React.

## What's in here

```
components/ui/ai-error-handler.tsx                 the component, verbatim
components/ui/ai-error-handler-utils/alert.tsx     shadcn Alert (supports the `live` prop)
components/ui/ai-error-handler-utils/button.tsx    shadcn Button (+ `icon-sm` size)
components/ui/login-form.tsx                       the login form (Unsplash + svgrepo assets swapped in)
components/demo/ai-error-handler-demo.tsx          demo, verbatim
components/demo/login-form-demo.tsx                demo, verbatim
lib/utils.ts                                       the `cn` helper
```

## If you DO want a React/shadcn front-end later

The default shadcn component path is **`components/ui`** and it matters because the
shadcn CLI (`npx shadcn@latest add …`) writes there by convention and every
generated import is `@/components/ui/*`; putting primitives anywhere else means
editing every `add`ed file by hand and losing `npx shadcn diff` updates.

```bash
# 1. scaffold (Vite + React + TS shown; Next.js is npx create-next-app@latest)
npm create vite@latest tenant-vision-web -- --template react-ts
cd tenant-vision-web && npm install

# 2. Tailwind
npm install -D tailwindcss postcss autoprefixer
npx tailwindcss init -p

# 3. shadcn — creates components.json, lib/utils.ts, the @/* alias, and components/ui/
npx shadcn@latest init

# 4. the primitives this bundle needs
npx shadcn@latest add alert button
npm install lucide-react class-variance-authority clsx tailwind-merge @radix-ui/react-slot

# 5. copy the files
#   components/ui/ai-error-handler.tsx
#   components/ui/ai-error-handler-utils/alert.tsx   (or use the shadcn `alert` + add the `live` prop)
#   components/ui/ai-error-handler-utils/button.tsx  (or use the shadcn `button` + add size "icon-sm")
#   components/ui/login-form.tsx
```

Verify `tsconfig.json` has:

```json
{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }
```

## Answers to the integration questions (for the ported version)

- **Props / data:** `AIErrorHandler` takes `error` (`string | Error | null`),
  `title`, `onRetry` (may return a promise), `onDismiss`, `className`. The ported
  `TVAlert.error(container, { title, error, onRetry, onDismiss, variant })` mirrors
  that. Real error strings should come from the Supabase / Pesapal call sites.
- **State:** a single `isRetrying` boolean → in the port, `data-loading` on the
  Retry button while its promise is pending.
- **Assets:** none required. Icons are lucide (`AlertTriangle`, `Loader2`,
  `RefreshCw`, `X`); the port draws the same shapes as inline SVG. The login form's
  left panel uses a local property photo (`../assets/real_house4.jpg`); the
  reference `.tsx` here points at an Unsplash image (`photo-1600585154340-be6161a56a0c`).
- **Responsive:** the alert stacks its title/dismiss column-first and goes row at
  `sm:` (560px); the login form hides its image panel below `md:` / 900px.
- **Where to use it:** every place the app surfaces a failure — a failed data
  refresh, a save that didn't persist, an overdue notice, a login failure. All of
  those now route through the one component so they look and behave identically.
