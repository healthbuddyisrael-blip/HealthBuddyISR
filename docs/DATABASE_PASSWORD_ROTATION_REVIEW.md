# Production PostgreSQL password dependency review

Read-only inspection October 11, 2026 at 18:46 UTC. **No password reset or production change.**

The audited live application is independent of the PostgreSQL password. Source:
`src/lib/supabase/server.ts`, `client.ts`, `proxy.ts`, `privileged.ts`;
`src/lib/env/schema.ts` and `server.ts` contain no SQL connection/password variable.
The Supabase JavaScript clients use HTTPS URL/API keys and user Auth sessions.
The [official connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres)
distinguishes these clients from PostgreSQL direct/pooler clients.

Production Vercel variable names inspected: ADMIN_EMAIL, AUTH_CONTEXT_SECRET, EMAIL_FROM,
GMAIL_APP_PASSWORD, GMAIL_USER, NEXT_PUBLIC_APP_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. None stores a PostgreSQL password/DSN.
Deployed crons: 0. Supabase Edge Functions: 0. No application cron schema/installed pg_cron extension.
Provider scheduler sessions exist; these are not evidence of configured application jobs.
Connection inventory showed only provider services/Management API at inspection time; this does not
exclude dormant external SQL clients, BI integrations, desktop tools or another operator's secret store.

Existing inspected credential locations: local operator environment files, inherited process environment,
Vercel production configuration and Windows Supabase CLI credential targets. No available production
PostgreSQL password. Windows CLI target holds the Management API token. Stage credentials are separate
and must never be tried against production. No values were printed or committed.

| Consumer | Dependency / action after an approved reset |
| --- | --- |
| Health Buddy browser/Next.js/Auth/Storage runtime | No PostgreSQL password dependency found; retain existing URL/API/session/context/SMTP configuration |
| Management API SQL/preflight tools | Use Management API access token, not the operator PostgreSQL password |
| Native backup/psql/migration tools | Update protected PostgreSQL password and direct/session/transaction pooler connections using the postgres role |
| External SQL/BI/desktop clients | Unknown ownership/existence; owner must confirm and update saved credentials if any |

**Assessment:** a controlled reset is reasonable for this pilot after the owner confirms any external
SQL consumers. No audited application deployment change is required. It is not an unconditional
guarantee of uninterrupted provider services; monitor existing-app reads immediately afterward.

Safest/quickest next step: retrieve the original password from the owner's password manager. If it
cannot be recovered, request separate approval for one production PostgreSQL password reset, save the
replacement securely, update SQL tools and immediately capture/verify the encrypted read-only backup.
Do not rotate API keys, Auth JWT settings, SMTP or participant passwords as part of this action.
Reset authorization does not authorize production migrations/deployment.

Evidence: `.local-postgres/release-recovery/fast-track-inspection.json`.
