# IAS — Universal Attendance & Project Platform

A full-stack React + Express attendance, event operations, and compliance platform with cryptographic QR rotation, offline-first scanning, supervisor workflows, verifiable PDF certificates, and a D1–D7 admin and auditor console.

## Supported Modes

IAS supports multi-mode attendance and participation workflows across organizations:

- **Internships** — scheduled attendance windows, weekday commitments, daily logbooks, supervisor exception review, and completion certificates.
- **Hackathons** — multi-day check-in/check-out, team/track custom fields, live roster telemetry, and participant verification.
- **Conferences & Events** — isolated multi-tenant events, session QR codes, registration/custom tracking fields, and badge/certificate issuance.
- **Workplace & Corporate** — project location/site attendance windows, late thresholds, device binding, and audit-ready CSV/PDF reporting.
- **Occasions** — single or recurring gatherings with rotating entrance codes, live headcounts, and verified attendance logs.

## Core Features

- **Camera QR Scanner**: Real-time camera scanning (`getUserMedia` + `jsQR`), front/rear camera toggle, torch control, QR image upload, 6-character kiosk backup code entry, `?t=` deep-link auto-scan, `Idempotency-Key` deduplication, `clientTime` stamping, and automatic offline queueing.
- **Live Kiosk Display**: Server-driven session lifecycle (`before`, `open`, `late`, `checkout`, `closed`, `cancelled`), rotating HMAC-signed QR payloads with 6-character backup codes, project location switcher, optional `X-Kiosk-Key` terminal lock, Fullscreen mode, Screen Wake Lock, and 30-second heartbeat reporting.
- **Isolated Multi-Tenant Events**: Dedicated event spaces with isolated rosters, schedules, check-in rules, and management tools (`src/screens/Events.jsx`, `src/screens/supervisor/EventsManager.jsx`, `server/events.js`).
- **Custom Tracking Fields**: Configurable per-event and per-program metadata fields captured during check-in, registration, and reporting.
- **Daily Logbooks**: Participant daily work/activity submissions (`src/screens/Logbook.jsx`) with supervisor review and approval workflows (`src/screens/supervisor/LogbookReview.jsx`).
- **Predictive Analytics**: Attendance trends, lateness risk indicators, and project team analytics (`src/screens/supervisor/Analytics.jsx`).
- **Verified PDF Certificates**: Server-generated PDF certificates (`pdfkit` in `server/certificate.js`) with public verification (`src/screens/VerifyCert.jsx`).
- **6-Role RBAC**: Role-based access control across `internee`, `supervisor`, `campus_admin`, `programme_admin`, `auditor`, and `kiosk`.
- **D1–D7 Admin & Auditor Console**: Multi-tab governance suite (`src/screens/admin/`) covering Overview, Users & Roles, Project Locations, Rules, Compliance, Retention, and Audit Logs.
- **PWA Offline Sync**: Local scan queueing when offline with automatic replay and reconciliation upon reconnection.
- **SSE Live Updates**: Server-Sent Events (`server/nextgen.js`) pushing real-time roster, kiosk, and queue updates to active clients.
- **Webhooks**: Outbound webhook delivery for attendance and event lifecycle integrations.

## Quick Start

```bash
npm install
npm run dev
```

- Web client (Vite): `http://localhost:5173`
- API server (Express): `http://localhost:3001` (configurable via `PORT`)

Individual scripts:

- `npm run dev:server` — run only the Express API server (`node server/index.js`)
- `npm run dev:client` — run only the Vite dev server
- `npm run preview` — preview the production `dist/` bundle locally on port `4173`

## Production Build

```bash
npm run build
```

Builds the static frontend bundle into `dist/`, served alongside `/api/*` in production.

## Environment Variables

Copy `.env.example` to `.env` and configure production secrets before deploying:

| Variable | Purpose |
|---|---|
| `PORT` | Local Express server port (default `3001`). |
| `JWT_SECRET` | Strong random HMAC-SHA256 secret used to sign JWT session tokens. |
| `KIOSK_SECRET` | Strong random HMAC-SHA256 secret used to sign rotating 60-second kiosk QR tokens and backup codes. |
| `GOOGLE_CLIENT_ID` | Google Identity Services OAuth Client ID for server-side ID token verification. |
| `VITE_GOOGLE_CLIENT_ID` | Google OAuth Client ID exposed to the Vite frontend bundle. |
| `IAS_DB_PATH` | Optional filesystem path override for persistent JSON/SQLite storage. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Optional SMTP relay credentials for transactional OTP and notification emails. |

## Vercel Serverless Deployment

The repository includes `vercel.json` and `api/index.js` for zero-config Vercel deployment:

1. Push the repository to your Git provider and import the project in Vercel.
2. Set `JWT_SECRET`, `KIOSK_SECRET`, `GOOGLE_CLIENT_ID`, `VITE_GOOGLE_CLIENT_ID`, and SMTP variables in **Project Settings → Environment Variables**.
3. Deploy with build command `npm run build` and output directory `dist`.
4. `vercel.json` routes `/api/*` requests to `/api/index.js` and all frontend routes to `/index.html`.

## Project Structure

```text
internship-attendance-app/
├── api/
│   └── index.js              Vercel serverless API entrypoint
├── server/
│   ├── index.js              Local Express server runner
│   ├── app.js                Core API routes, attendance, RBAC, and admin endpoints
│   ├── auth.js               JWT, Google OAuth, and OTP verification
│   ├── kiosk.js              Rotating signed QR tokens, backup codes, and heartbeats
│   ├── events.js             Isolated multi-tenant events & custom fields
│   ├── certificate.js        PDF certificate generation & verification
│   ├── nextgen.js            SSE live updates, webhooks, and analytics
│   ├── reports.js            CSV/PDF reporting exports
│   └── db.js                 Persistence layer
├── src/
│   ├── main.jsx              Application bootstrap
│   ├── App.jsx               Routes & shell
│   ├── router.jsx            Hash router
│   ├── data/                 Store & sync state
│   ├── lib/                  API client, formatting, CSV helpers
│   ├── components/           Shared UI primitives & icons
│   ├── styles/               Design tokens & CSS
│   └── screens/
│       ├── Scanner.jsx       Live camera QR scanner, image upload, backup code & offline queue
│       ├── Kiosk.jsx         Live kiosk display with rotating QR, wake lock & fullscreen
│       ├── Result.jsx        Check-in/out & hold/error result views
│       ├── Home.jsx          Participant dashboard
│       ├── Events.jsx        Multi-tenant events view
│       ├── Logbook.jsx       Daily logbook submission
│       ├── History.jsx       Attendance history
│       ├── Requests.jsx      Correction & leave requests
│       ├── Profile.jsx       User profile & bound device
│       ├── VerifyCert.jsx    Public certificate verification
│       ├── auth/             Sign-in flows
│       ├── onboarding/       Schedule setup
│       ├── supervisor/       Roster, exceptions, decisions, display health, analytics, events, logbooks, reports
│       └── admin/            D1–D7 Admin & Auditor console
├── .env.example              Environment variable template
├── vercel.json               Vercel routing configuration
└── vite.config.js            Vite configuration
```
