# HTH 2027 - Product Spec

## 1. Overview

"Hunting the Heavens 2027" is a campus puzzle hunt for a college astronomy club. Teams solve three themed sections; organizers manage content, teams and answer verification from an admin app.

Goals: run the event on phones, keep all content in the database, let organizers edit everything live, and keep answers and admin controls server-side.

## 2. Roles

| Role | Who | Credentials |
|---|---|---|
| Contestant (team) | One account per team | Join code + username + password |
| Admin | Organizing committee only | Access key; no self-registration |

There are no volunteer accounts. Pointing checks are approved by admins from the verification feed.

## 3. Routes and screens

Client-side routes, served by the same static bundle:

| Route | Screen |
|---|---|
| `/` | Login / register (unauthenticated); menu (authenticated) |
| `/section/:id` | Section intro (title, guidelines, Start) |
| `/section/:id/play` | Puzzle view (questions, story, answer inputs) |
| `/admin` | Admin login, or admin overview when signed in |
| `/admin/teams`, `/admin/teams/:id` | Team list and team progress |
| `/admin/content` | Content editor |
| `/admin/feed` | Verification feed |
| `/admin/history` | Admin action history |

The map overlay is a full-screen overlay opened from a map icon, not a route.
Unknown routes redirect to `/`.

## 4. Auth and onboarding

### 4.1 Team registration

Form: join code, team display name, username, password, confirm password.

- Join code is validated server-side against a hashed code. Wrong code shows a generic error.
- Username: 3-32 chars, `a-z`, `0-9`, `_` or `-`, stored lowercase, unique. Login handle.
- Display name: 2-40 chars, free text, shown in the UI and admin.
- Password: minimum 8 chars.
- Successful registration signs the team in and unlocks section 1.
- Registration can be closed by an admin (`registration_open` config).

### 4.2 Login and session

- Login with username + password. Sessions persist across reloads; Logout is always reachable.
- Admin can reset a team's password and revoke its sessions from the admin app.
- No email, password recovery or self-service reset. The organizing committee handles it.

### 4.3 Admin login

- Single shared access key, verified by a Supabase Edge Function. Never shipped to the client.
- Failed attempts use a generic error and a delay. No self-registration, no account list.
- Admin sessions expire; the key can be rotated between events.

## 5. Contestant experience

### 5.1 Menu

Three section cards in order, each showing locked / unlocked / completed and the section title. A map icon is available when the team has revealed map points. Header shows event name, team name and logout.

### 5.2 Section intro

Title, guidelines, and a Start button. Shown each time a section is opened (not persisted).

### 5.3 Puzzle view

- S1: one riddle card at a time (carousel), with question text, optional image, answer input and SOLVE.
- S2: page viewer with title, story text, breadcrumb trail, next-hop link and an answer input when the hop requires one.
- S3: sequential cards, one sub-question at a time, story pages between hops, map icon in the header.

The card always shows: attempts remaining (when finite), current state, feedback after a submission, and any admin review note. The input is disabled while a submission is pending review or when the question is locked.

### 5.4 Map overlay

Full-screen overlay with the modified campus map, revealed location markers, and constellation lines drawn between revealed points in order. Points and lines appear as sub-questions are solved. Legend lists revealed locations. Close button and keyboard escape.

## 6. Game rules

### 6.1 Global rules

- **Unlock order:** section 1 is unlocked at registration. A section unlocks when every active main question in the previous section is solved. Admin can override per team.
- **Attempts:** consumed on every answer submission, correct or wrong. Defaults: S1 = 2, S2 = 2, S3 = unlimited.
- **Locking:** the input locks on a correct answer or when attempts are exhausted. A pending admin review also locks the input until reviewed.
- **Admin verification:** a rejected answer shows the review note; the attempt is already consumed. If attempts remain, the team may try again.
- **Scoring:** each solved question awards its points. An approved pointing check adds its bonus. Points are awarded once per question.
- **Admin overrides:** unlock/lock a section, reset a question's attempts and state, approve/reject submissions, reset password/session.
- **Spoilers:** accepted answers, future questions and locked content are never sent to the client.

### 6.2 Section 1 - Time, Place, Object

- 3-4 main questions, all shown in a carousel once the section is unlocked.
- Admin-checked answers. 2 attempts per question.
- Each question resolves to a time, a place and an object. This solution summary is shown after the question is solved.
- Questions flagged with a pointing task (🔭): after solving, the team can request a pointing check. An admin approves it in the feed and the bonus is awarded.

### 6.3 Section 2 - The Wiki Hop

- Sequential chain of hops. Hop N is visible only after hop N-1 is solved; solved hops stay readable.
- Auto-checked answers, 2 attempts per question.
- Hops without an answer use a Continue button that marks them complete.
- Breadcrumb shows the visited trail.

### 6.4 Section 3 - The Constellation Chase

- 3 main questions, each with 5-7 sub-questions. Sub-questions are sequential within their main question.
- Unlimited attempts. Auto-checked.
- Each sub-question is tied to a campus location; solving it reveals that point on the map. Connecting a main question's points in order draws its constellation.
- The main question's answer input appears only after all its sub-questions are solved. The answer is a constellation name.
- Section completes when all 3 main questions are solved.

### 6.5 Answer matching

Answers are normalized (case, accents, punctuation, whitespace) and compared to the question's accepted-answer aliases. No fuzzy matching. Admins maintain aliases.

## 7. Admin experience

| Screen | Requirements |
|---|---|
| Overview | Live counts: registered teams, total solves, pending verifications, teams active in the last 5 minutes |
| Team progress | Per team: current section, solved questions, attempts, points, session state; reset password/session; unlock/lock section; reset question |
| Content editor | CRUD sections, questions, accepted answers, story pages and media; reorder everything; activate/deactivate; rotate join code; edit game config |
| Verification feed | Pending answer and pointing submissions; approve/reject with a note; live updates |
| History | Log of admin actions: who, what, target, when |

Content edits are live immediately; no redeploy.

## 8. Realtime

- Contestants: section unlocks, progress changes and submission reviews for their own team.
- Admins: overview counts, verification feed and team progress.
- Everything else refetches on navigation.

## 9. Non-functional requirements

- Mobile-first; usable from 360 px; no horizontal scrolling.
- Loading, empty, error and offline-network states for every data screen.
- Accessible: semantic HTML, labelled inputs, visible focus, keyboard-operable overlays, WCAG AA target.
- Answers submitted by paste or typed; leading/trailing whitespace ignored.
- No secrets, accepted answers or admin key in the bundle; verify before release.
- Supported: current Chrome, Firefox, Safari, and iOS Safari 15+.

## 10. Out of scope

- Public leaderboard or scores visible to teams
- Email sending, password recovery, push notifications
- Offline play, native apps, i18n, payments
- Multi-event or multi-club tenancy
- Volunteer accounts or a separate volunteer app

## 11. Decisions

| Decision | Choice |
|---|---|
| Build scope | Full PRD, built in phases |
| Team accounts | Join-code registration, username + password |
| Admin access | Supabase Edge Function validates the access key |
| Answer checking | S1 admin-verified; S2 and S3 auto-checked |
| Matching | Normalized exact match against alias list |
| Content | Placeholder seed content; real puzzles entered via admin |
| Devices | Mobile-first, responsive |
| Map | Map image + SVG overlay, normalized coordinates |
| Realtime | Admin feed and team unlock state |
| Scoring | Points per question + pointing bonus |
| Local development | SQL seed + env-gated mock adapter |
| Visual design | Club-authored `specs/ui-design.md` |
