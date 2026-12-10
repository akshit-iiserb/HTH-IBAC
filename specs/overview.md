# HTH 2027 - Project Overview

Living status document. Non-normative: behavior is defined by `SPEC.md`, `DATA_MODEL.md`,
`DESIGN.md` and `ACCEPTANCE.md`.

Last updated: 2026-12-10

## Status snapshot

| Item | Value |
|---|---|
| Current milestone | M5 - Event readiness (implementation complete; live deploy pending operator) |
| Next milestone | Live verification + event setup (README.md checklist) |
| Application | Built: contestant + admin + content editor (649 tests passing) |
| Spec set | Complete |
| Visual design | Club-provided `frontend/` folder implemented (heavens/midnight/nebula themes); `ui-design.md` still absent |
| Supabase project | Not provisioned |
| Vercel project | Not provisioned |
| Real puzzle content | Not provided; placeholder seed + local placeholder campus map ship in repo |

## What we are building

Web app for **Hunting the Heavens 2027**, a campus puzzle hunt run by a college astronomy
club. Teams register with a join code, play three sections on their phones, and organizers
manage the event from an admin app. Static Vite frontend on Vercel; Supabase for data, auth,
storage, realtime and Edge Functions.

## Milestone map

| Milestone | Scope | Status |
|---|---|---|
| M0 | Specification | Done |
| M1 | Foundation | Done |
| M2 | Contestant experience | Done |
| M3 | Admin core | Done |
| M4 | Content editor | Done |
| M5 | Event readiness | In progress (live deploy pending) |

Checklists and the progress log live in `milestone.md`.

## Documents

| File | Purpose |
|---|---|
| `../AGENTS.md` | Agent entrypoint, constraints and build phases |
| `SPEC.md` | Product behavior and game rules |
| `DATA_MODEL.md` | Schema, RPCs, auth, RLS, storage, realtime |
| `DESIGN.md` | UX structure, states, responsive and accessibility |
| `ACCEPTANCE.md` | Testable definition of done per phase |
| `ui-design.md` | Visual language (club-authored, pending) |
| `../HTH-2027-PRD.md` | Original PRD (background) |

## Open dependencies

- `ui-design.md` - still absent; `frontend/` served as the visual source for the redo
- Supabase project and Edge Function secrets
- Vercel project
- Real 2027 puzzle content and campus map image
- Event join code and admin access key

## How to keep this current

At the end of each milestone: update the snapshot and milestone map here, then add a row to
the progress log in `milestone.md`. Keep both files short.
