# Hunting the Heavens 2027

## What the event is about

**Hunting the Heavens 2027** is a campus puzzle hunt run by **IBAC, the Astronomy Club of IISER Bhopal**. Teams play across the campus on their phones, solving three sections in order:

1. **Section 1 — Time, Place, Object:** riddles whose answers are checked by organizers; each solved question reveals a time, a place, and an object. Some questions carry an optional telescope-pointing task for bonus points.
2. **Section 2 — The Wiki Hop:** a sequential chain of story hops where each answer unlocks the next page.
3. **Section 3 — The Constellation Chase:** sub-questions tied to real campus locations; solving them reveals points on the campus map and draws constellations, until the team names each constellation.

Organizers run the event from the admin app: verifying answers, tracking team progress, and editing all puzzles live from the browser — no redeploy needed.

Live site: **https://hth-ibac.vercel.app**

## Who can register as a team

Any student team that has the event **join code** (handed out by the organizers at the venue / in event communications). Registration is one account per team:

- Join code (from the organizers) + team display name + username + password
- No email is needed — accounts use username + password only; there is no password recovery, so organizers reset credentials from the admin app if a team is locked out
- Registration can be opened or closed by the organizers from **Admin → Game settings**
- Successful registration signs the team in immediately with Section 1 unlocked

Organizers access the admin app separately at `/admin` with the shared committee access key (never shipped to the browser).

## Folder structure

```
.
├── index.html                  # App entry page
├── vite.config.js              # Vite build/dev config
├── vercel.json                 # Vercel SPA rewrites + security headers
├── package.json                # Scripts: dev / build / test
├── .env.example                # Public env vars only (see Deployment)
├── supabase_schema.sql         # Database: tables, RLS, RPCs, triggers
├── public/
│   ├── favicon.png
│   └── map-placeholder.svg     # Placeholder campus map (replaced by real map)
├── src/
│   ├── main.js                 # Boot
│   ├── app.js                  # Router (/, /section/:id, /admin…)
│   ├── styles.css              # Theme tokens (heavens / midnight / nebula)
│   ├── assets/                 # Fonts, IBAC logos, hero black-hole film
│   ├── components/             # Design system: button, input, dialog, table…
│   ├── sections/               # Contestant screens: landing hero, auth popup,
│   │                           #   menu, section intro, puzzle views, map overlay
│   ├── admin/                  # Organizer screens: login, overview, feed,
│   │                           #   teams, history, content editor, settings
│   └── lib/
│       ├── api/                # Data layer: Supabase adapter + mock adapter
│       │   └── mock/           # In-memory demo backend (VITE_USE_MOCKS=1)
│       ├── game-logic.js       # Pure game rules (normalization, attempts, scoring)
│       ├── theme.js            # Theme switching
│       └── supabase.js         # Supabase client factory
├── supabase/
│   ├── seed.sql                # Placeholder event content + join code (HTH2027)
│   ├── seed-demo.sql           # Optional demo teams (staging only — never prod)
│   ├── config.toml
│   ├── functions/
│   │   ├── register-team/      # Join-code registration Edge Function
│   │   ├── admin-login/        # Access-key → admin session Edge Function
│   │   └── admin-team-reset/   # Password/session reset Edge Function
│   └── README.md               # Backend verification queries
├── specs/                      # SPEC, DATA_MODEL, DESIGN, ACCEPTANCE, plan
├── frontend/                   # Club-provided design reference (hero + styles)
├── design-inspo/               # Source artwork (do not edit)
├── state.md                    # Build status / handoff
└── AGENTS.md                   # Agent + contributor guide
```

## Deployment

| Piece | Where | Access |
|---|---|---|
| Frontend (static site) | **Vercel** — https://hth-ibac.vercel.app (project `hth-ibac`) | Deployed from this repo's `main` branch; only the Vercel account owner (IBAC deployment account, Hobby plan) can change env vars or redeploy |
| Database, Auth, Storage, Realtime | **Supabase** — project `supabase-claret-arrow` (`neknzyqqavtjdyjfofvn.supabase.co`) | Project owner only (same organizer account); data protected by Row Level Security — teams can only ever see their own progress |
| Edge Functions | Supabase (`register-team`, `admin-login`, `admin-team-reset`) | Run with server-side secrets only; the service-role key never leaves Supabase |
| Admin app | `/admin` on the same site | Organizers only, via the shared access key (stored solely as a Supabase secret) |

Environment variables in Vercel (public by design — safe in the browser):

```
VITE_SUPABASE_URL=https://neknzyqqavtjdyjfofvn.supabase.co
VITE_SUPABASE_ANON_KEY=<publishable key from Supabase → API Keys>
VITE_USE_MOCKS=0
```

Local development without any backend also works: `VITE_USE_MOCKS=1 npm run dev` runs the full app against the in-memory mock (demo teams `demo-andromeda` / `demo-cassiopeia`, admin key `demo-admin-key`).

---

Powered by Cyberheathens
