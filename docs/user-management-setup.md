# BotCreator User Management Setup

This is the backend integration contract for the existing Cloudflare D1 database `botcreator-main`.
No admin page, dashboard, or `/admin` route is part of this setup.

## Existing database
- `users`: email, display_name, created_at, updated_at, role, status, deleted_at.
- `bots`: existing bot ownership records; keep the current `owner_email -> users.email` relationship.
- `sessions`: hashed session records with expiry and revocation timestamps.
- `audit_logs`: security and account-management events.

Do not recreate or rename the existing `users` or `bots` tables.

## Planned private API surface (not implemented yet)
- `POST /api/auth/logout`: revoke the current persisted session.
- `GET /api/me`: return the signed-in user's safe profile and account status.
- `DELETE /api/me`: begin account deletion only after recent re-authentication; revoke sessions. Bot disposition must be explicit and must not silently delete TBC bots.
- `GET /api/owner/users`: owner-only user list.
- `PATCH /api/owner/users/:id`: owner-only block/unblock/status changes.
- `DELETE /api/owner/users/:id`: owner-only account deletion workflow, with audit event.
- No browser page or public navigation entry for owner APIs.

## Security requirements before enabling endpoints
1. Persist sessions as SHA-256 hashes; never store raw bearer tokens.
2. Every authenticated request checks session expiry, revocation, and `users.status='active'`.
3. Google OAuth and email OTP must both create the same persisted user/session format.
4. Owner authorization is server-side only. Never trust a role, email, or owner flag supplied by the browser.
5. Owner access must require an enrolled, origin-bound WebAuthn passkey on the owner's phone plus an active server-side owner role. A phone user-agent string, IP address, localStorage flag, hidden URL, or secret embedded in HTML is not device authentication.
6. Keep owner credentials and Cloudflare API credentials in Vercel server-side environment variables only.
7. Apply rate limits, CSRF/origin checks for cookie-based mutations, input validation, and audit logs.
8. Account deletion must revoke sessions and follow an explicit bot/data retention policy. Do not delete TBC bots automatically.
9. Never log OTPs, session tokens, API keys, or bot tokens.

## Required deployment configuration
The Vercel server runtime still needs a server-side D1 connection. Before implementing live endpoints, configure a narrowly scoped Cloudflare API token for D1 access (or move database access behind a Cloudflare Worker with a D1 binding), plus the database identifiers. Do not reuse the TBC API key as a Cloudflare credential.

## Current status
Database schema and this integration contract are prepared. The live auth/session APIs and owner passkey enrollment are intentionally not enabled yet. This avoids exposing a half-secured account-management surface before the owner device is enrolled and D1 server credentials are configured.
