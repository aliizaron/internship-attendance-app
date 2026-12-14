# Internship Attendance — front-end demo

A standalone React build of the approved design package. It covers the P0 screens, the three P1
screens the flows needed, and the kiosk, with mock data and a demo time switch.

This folder is self-contained. The source design package lives separately at
`~/Desktop/internship-attendance/design/` and is only needed for reference.

## Run it

```bash
cd ~/Desktop/internship-attendance-app
npm install
npm run dev
```

Open **http://localhost:5173/**.

`npm run build` produces a static build in `dist/`; `npm run preview` serves it on port 4173.

## Demo controls

A black bar sits at the top of every screen. It is not part of the product.

| Control | What it does |
|---|---|
| **Internee / Supervisor / Kiosk** | Jumps between the three audiences. |
| **07:12 · 08:12 · 16:42** | Moves the demo clock. Before the window, mid-window, and check-out time. |
| **Reset** | Clears local state and starts over at the login screen. |

Other demo affordances:

- **One-time code:** the demo code is **482 913**. The *Use it* link fills it in.
- **Scanner:** pick any outcome — valid, expired, already checked in, outside window, unapproved
  device, invalid code, saved offline. The screens that follow are the real A9 variants.
- **Kiosk:** the state pill at the bottom switches Live / Before 07:30 / Offline / Closed. The QR
  token itself really does rotate every 60 seconds, with a countdown in the pill.
- **Supervisor decisions:** Approve or Reject opens C4 with a required reason, an optional note and
  a consequence line. Decisions remove the item from the queue and update the roster.
- **Export:** *Export CSV* on Roster and Reports downloads a real CSV of the mock roster.

State is kept in `localStorage` under `ias-demo-v1` and expires at midnight, so the demo starts
clean each day. **Reset** clears it immediately.

## What is implemented

| Area | Screens |
|---|---|
| Auth | A2 Log in, A3 Verify code, F1 staff variant via the role switch |
| Onboarding | A4 Choose your days, A5 You're set up |
| Internee | A6/A10 Home (before window, ready, checked in, complete), A7 Scanner + Can't scan, A8 Success, A9 Failure ×6, A12 History + day detail, A14 Schedule, A15 Requests + A16 New request, A17 Profile and device |
| Supervisor | C1 Live roster, C2 Internee detail, C3 Exception queue, C4 Decision modal, C6 Display health, D2 Reports |
| Kiosk | B1 Idle, B2 Live QR, B3 Offline, B4 Closed |

## Behaviour that matches the manual

- Check-in only inside 07:30–09:30; late after 08:15; check-out opens at 15:30.
- Hours are shown as `h mm` from real in/out times, never rounded to "8 hours".
- Two days minimum; Sunday is closed; changes take effect next Monday and notify the supervisor.
- Email + one-time code only. No password, no location, no campus-network check.
- Device binding is visible in the profile and in the failure screens.
- Success says **Checked in · 08:02**, never "Attendance recorded".
- Every failure names the next step; status is always icon + text + colour.
- Kiosk keeps the last code while refreshing and never animates the QR itself.

## Structure

```
internship-attendance-app/
├── index.html
├── vite.config.js
└── src/
    ├── main.jsx              entry
    ├── App.jsx               routes, demo bar, role switch
    ├── router.jsx            hash router
    ├── data/
    │   ├── seed.js           deterministic mock records, roster, queues
    │   └── store.jsx         app state, window rules, persistence
    ├── components/
    │   ├── icons.jsx         30 stroke icons
    │   └── ui.jsx            buttons, badges, sheet, shells, nav
    ├── lib/
    │   ├── format.js         dates and month maths
    │   └── csv.js            CSV export helper
    ├── screens/              internee screens
    │   ├── auth/             login, verify
    │   ├── onboarding/       days, welcome
    │   └── supervisor/       roster, decision, exceptions, reports, display, person
    └── styles/
        ├── tokens.css        Quiet Authority tokens (copy of the design file)
        └── app.css           component and layout styles
```

Fonts (Sora, Inter, JetBrains Mono) load from Google Fonts. If the machine is offline, the app
falls back to system fonts and everything still works.

## Not in this demo

- No backend, no email delivery, no camera access: the scanner is simulated on purpose.
- Administrator and auditor screens (D1, D3–D7) are not built; the design package covers them.
- PDF export, passkeys, and multi-campus switching are out of scope for v1.
