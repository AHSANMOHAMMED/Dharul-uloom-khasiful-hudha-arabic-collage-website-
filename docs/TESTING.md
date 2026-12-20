# Testing

## Prerequisites

- Node.js 22 or newer for the web app and archived backend tests
- Node.js 22.13 or newer for mobile checks
- Docker and `psql` for the isolated database suite
- Deno for Edge Function checks
- Chromium for local Playwright E2E tests

## Web application

```bash
npm ci
npm run lint
npm test
npm run build
```

The Vitest suite covers frontend utilities, components, role behavior, ERP
workflows, and internationalization.

### Browser end-to-end tests

Install the Playwright browser once, then run the E2E suite:

```bash
npx playwright install chromium
npm run test:e2e
```

The E2E suite covers public navigation and rendering, language direction,
responsive navigation, role dashboards, and access boundaries. Tests use mocked
auth/data where appropriate; they do not prove staging or production integrations.

### Database and authorization tests

```bash
npm run test:db
```

The script applies checked-in migrations and runs RLS/ERP and business-logic
regressions against a disposable Postgres database. It starts a temporary
Postgres 16 container when Docker is available. Alternatively, set
`TEST_DATABASE_URL` to a disposable non-production database and ensure `psql` is
installed. The script refuses Supabase-hosted URLs.

### Edge Functions

```bash
deno check supabase/functions/*/index.ts
deno test supabase/functions/_shared/
```

## Mobile application

```bash
cd mobile
npm ci
npx expo config --type public
npx expo-doctor
npm audit --omit=dev --audit-level=high
npx expo export --platform android --output-dir /tmp/dukh-mobile-export
```

Expo Doctor's schema and package checks may require network access. The Android
export validates the JavaScript bundle; it is not a native store build.

## Archived backend

The Express/Mongoose backend is deprecated. Its isolated regression tests can be
run for historical maintenance:

```bash
cd backend
npm ci
npm test
```

They do not validate the live Supabase API.

## Release acceptance

Passing local checks is not production acceptance. Staging migration, payment,
backup/restore, role-specific user acceptance, and policy sign-offs are tracked in
[Go-live](./GO_LIVE.md), [Operations drills](./OPS_DRILLS.md), and
[Policy sign-off](./POLICY_SIGN_OFF.md).
