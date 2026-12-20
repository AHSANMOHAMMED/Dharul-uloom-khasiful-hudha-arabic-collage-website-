# Development

## Prerequisites

- Node.js 22 or newer and npm
- A Supabase project for authenticated and data-backed workflows
- Node.js 22.13 or newer for the Expo mobile app

## Web application

```bash
cp .env.example .env
# Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env.
npm ci
npm run dev
```

The Vite app is served at `http://localhost:3000`. For the supported architecture,
see [Platform guide](./PLATFORM_GUIDE.md). Do not apply database migrations to a
production project from a local development shell; use the reviewed deployment
process in [Go-live](./GO_LIVE.md).

## Mobile application

```bash
cd mobile
npm ci
npx expo start
```

Set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` in `mobile/.env`.
See [mobile README](../mobile/README.md) for app structure and diagnostics.

## Legacy API

`backend/` is archived Express/Mongoose code and is not used by the web or mobile
apps. Its opt-in requirements and historical tests are documented in
[`backend/README.md`](../backend/README.md). Do not deploy it as a second API.

## Further references

- [Testing](./TESTING.md)
- [Go-live and deployment](./GO_LIVE.md)
- [Incident runbook](./INCIDENT_RUNBOOK.md)
