# Hunting the Heavens 2027 - PRD

<!-- Attached requirement chats. Drop the original screenshots into ./assets/ with these names to render them. -->
![Image 1](./assets/hth-2027-requirements-1.png)
![Image 2](./assets/hth-2027-requirements-2.png)
![Image 3](./assets/hth-2027-requirements-3.png)

## 1. Structure

The site has two sides: a **contestant view** for teams and an **admin view** for organizers.

### 1.1 Views

| View | Purpose |
|---|---|
| `/` | Contestant app: login/register -> menu -> section view |
| `/admin` | Admin app (protected by the organizing committee's access key) |

### 1.2 Contestant screens

| Screen | What it shows |
|---|---|
| Login / Register | Team username + password, register link |
| Menu | Three section cards with locked/unlocked state |
| Section intro | Section title + guidelines before starting |
| Puzzle view | The active question card(s), answer input, attempts |
| Map overlay | Modified campus map, opened from its own icon |

### 1.3 Admin screens

| Screen | What it shows |
|---|---|
| Admin login | Access key held only by the organizing committee; no self-registration |
| Overview | Live stats: teams, total solves, pending verifications |
| Team progress | Per team: current section, solved questions, attempts, points, session state; reset session/password |
| Content editor | Add/edit/delete sections and questions, accepted answers, story pages, images and their order |
| Verification feed | Approve/reject answer submissions and pointing requests |
| History | Log of admin actions |

### 1.4 Roles

- **Contestant (team)** - plays the sections, submits answers, asks for pointing checks.
- **Admin** - organizing committee only, unlocked with the access key; sees all team progress, verifies answers, edits content and unlocks sections.

### 1.5 Player flow

`Login/Register -> Menu -> Section intro -> Puzzle view -> (Map overlay) -> Solved`

## 2. Sections

All questions and stories below are stored in the database and can be edited, reordered or added from the admin view without a redeploy.

Sections unlock in order: Section 1 is open first, and each following section opens only after the previous one is fully solved (the admin can still override the lock from the admin view).

### Section 1 - Time, Place, Object

- 3-4 main questions total.
- **Look:** one riddle card at a time (carousel), with the question text, optional image, an answer input and a `SOLVE` button.
- Each question resolves to a **time**, a **place** and an **object**; the team goes to the location and observes/points at the object.
- 🔭 questions carry a pointing task: the team shows the object to a volunteer, who marks it done, and bonus points are awarded.
- 2 attempts per question; the input locks after a correct answer or after both attempts.
- Answers in this section are checked by the admin from the verification feed.

### Section 2 - The Wiki Hop

- Chain of "wiki" pages that tell a story; each hop links to the next.
- **Look:** a page viewer with a title, story text and links, plus a breadcrumb/progress trail and an answer input when a hop requires one.
- New story this year, written to be easier to follow than the 2026 edition.
- 2 attempts per question; the input locks after a correct answer or after both attempts.

### Section 3 - The Constellation Chase

- 3 main questions; the final answer to each is a **constellation**.
- Each main question has **5-7 sub-questions**, each tied to a campus location. The locations, plotted in order, trace the constellation.
- **Look:** sequential cards - one sub-question at a time, with story pages between hops. A sub-question unlocks only after the previous one is solved.
- A dedicated **map icon** (not part of the question list) opens the modified campus map, showing visited locations and the constellation lines as they are revealed.
- New story this year; unlimited attempts.

## 3. Tech stack

| Layer | Choice |
|---|---|
| Markup | HTML |
| Styling | CSS |
| Logic | JavaScript |
| Build tool | Vite (dev server + bundler) |
| Backend / DB | Supabase (PostgreSQL) |
| Realtime | Supabase Realtime (team progress, section locks, admin feed) |
| File storage | Supabase Storage (puzzle images, map, artifacts) |
| Auth | Team username/password; admin access key for the organizing committee |
| Hosting | Vercel (static frontend) |

The frontend is a static bundle served by Vercel; content, team accounts and progress come from Supabase at runtime. The admin access key is verified by the backend, never hardcoded in the frontend.

### 3.1 Main data

`teams`, `sections`, `questions`, `progress`, `submissions`, `game_config`.

### 3.2 Project structure (high level)

```
index.html
vite.config.js
src/
  main.js               entry point
  app.js                routing and screen logic
  styles.css            global styles
  sections/             section 1-3 views
  admin/                admin screens (overview, team progress, content editor, feed)
  components/           shared UI (question card, map overlay)
  lib/supabase.js       Supabase client
supabase_schema.sql     database schema
```

Carried over from the 2026 build and extended with the admin content editor.
