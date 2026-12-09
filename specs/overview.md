# HTH 2027 - Project Overview

Living status document. Non-normative: behavior is defined by `SPEC.md`, `DATA_MODEL.md`,
`DESIGN.md` and `ACCEPTANCE.md`.

Last updated: 2026-12-09

## Status snapshot

| Item | Value |
|---|---|
| Current milestone | M0 - Specification (done) |
| Next milestone | M1 - Foundation |
| Application | Not scaffolded |
| Spec set | Complete |
| Visual design | Waiting on club-authored `ui-design.md` |
| Supabase project | Not provisioned |
| Vercel project | Not provisioned |
| Real puzzle content | Not provided; placeholder seed planned |

## What we are building

Web app for **Hunting the Heavens 2027**, a campus puzzle hunt run by a college astronomy
club. Teams register with a join code, play three sections on their phones, and organizers
manage the event from an admin app. Static Vite frontend on Vercel; Supabase for data, auth,
storage, realtime and Edge Functions.

## Milestone map

| Milestone | Scope | Status |
|---|---|---|
| M0 | Specification | Done |
| M1 | Foundation | Not started |
| M2 | Contestant experience | Not started |
| M3 | Admin core | Not started |
| M4 | Content editor | Not started |
| M5 | Event readiness | Not started |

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

- `ui-design.md` - visual tokens for the design handoff
- Supabase project and Edge Function secrets
- Vercel project
- Real 2027 puzzle content and campus map image
- Event join code and admin access key

## How to keep this current

At the end of each milestone: update the snapshot and milestone map here, then add a row to
the progress log in `milestone.md`. Keep both files short.
