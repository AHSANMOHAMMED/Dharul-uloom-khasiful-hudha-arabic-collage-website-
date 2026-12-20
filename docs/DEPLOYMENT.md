# Deployment

The production platform uses the Vite frontend, Supabase (Postgres, Auth, Storage,
and Edge Functions), and the optional Expo mobile app. The archived Express/Mongoose
service in `backend/` is not a production API.

Use the maintained [Go-live guide](./GO_LIVE.md) for deployment steps, environment
variables, migration sequencing, Edge Function deployment, mobile builds, and
rollback guidance. Do not follow archived MongoDB, Render, or Heroku deployment
instructions.

Production deployment requires operator-owned provider credentials. Keep secrets
out of source control and browser/mobile bundles; use the providers' encrypted
secret stores.
