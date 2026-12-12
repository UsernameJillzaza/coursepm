# CoursePM — System-Level Software Design Specification (SDS)

Version 0.4 · 2026-12-12 (F-12 implemented: summary and CSV export) · 0.3 · 2026-11-28 (F-09 implemented, Issue #78) · 0.2 2026-11-28 (CHG-01) · implements [srs.md](srs.md) v0.2 · 0.1 2026-11-15.

## 1. Architecture and stack

CoursePM is a **modular monolith** in three logical layers, using the same stack as our individual TokTickIT
labs (spec §5.1 encourages this; we already know how to test it).

| Layer | Technology | Responsibility |
| --- | --- | --- |
| UI | React 19 + Vite + TypeScript, React Router, Bootstrap 5 | Screens, client-side form hints, calling the API with the session cookie. **No business rule is trusted here.** |
| API / application | Node.js 24, Express 5, TypeScript | Authentication, authorization (role + record scope), validation, business rules BR-04 … BR-10, error mapping. |
| Data | PostgreSQL 18 through Prisma ORM 7 (migrations + seed) | Persistent storage; uniqueness and foreign-key constraints back up the rules (for example NFR-05). |
| Tests | Vitest (unit, API with Supertest against a real test database), React Testing Library, Playwright (E2E) | Verification at each level. |

```mermaid
flowchart LR
  B[Browser<br/>React SPA] -- "HTTPS JSON + HttpOnly cookie" --> A[Express API<br/>/api/*]
  A -- "Prisma Client" --> D[(PostgreSQL)]
  subgraph API
    M1[authenticate] --> M2[requireAuth] --> M3[scope loader<br/>record in caller's scope?] -- "no → 404" --> X[ ]
    M3 -- yes --> M4[role check<br/>for the operation] -- "wrong role → 403" --> Y[ ]
    M4 -- ok --> S[validation → rule functions<br/>→ transaction]
  end
```

**Where rules are enforced.** The public `GET /api/health` and `GET /api/ready` probes run before
`authenticate`, so liveness does not depend on session lookup. Other API requests pass
`authenticate`, which reads the session and sets the current user if there is one but never rejects.
**Protected routes** then pass `requireAuth` (401 without a valid session). The routes without
`requireAuth` are the NFR-01 exceptions: `POST /api/auth/login`, `GET /api/health`,
`GET /api/ready`, and `POST /api/auth/logout`, which is idempotent (it deletes
the session if there is one and answers 204 either way). For a route that targets a record (a team, milestone or submission),
the **scope loader runs first**: it fetches the record *together with* the caller's membership or
assignment and answers 404 when the record is missing **or** outside the caller's scope. Only then is
the **role checked for the operation** (403), so an outsider never learns that a record exists (D-03).
Routes without a target record (for example `GET /api/teams`, which is filtered by scope) need no
separate role check. Validation (400) and the rule checks (deadline, revision limit, and since CHG-01 feedback on the previous revision; 409) are small pure
functions in `server/src/rules/`, so they are unit-testable. The handler writes inside a Prisma
transaction.

**Concurrent submissions (NFR-05).** Two requests can read the same number of revisions and both try
revision *n + 1*. The insert runs in a transaction that re-reads the milestone and the current revision
count, plus whether the latest revision has feedback, and re-applies **all three** rules (deadline, revision limit,
feedback before resubmission since CHG-01) with the server clock. `UNIQUE
(milestoneId, revision)` makes the losing insert fail; the server then **retries the whole transaction
(up to 3 attempts)**, so the loser gets the next free revision if capacity remains, or `409
REVISION_LIMIT_REACHED` / `409 DEADLINE_PASSED` / `409 AWAITING_FEEDBACK` if the fresh state no longer allows it. If all
attempts collide, the client receives `409 CONFLICT` ("try again"). Covered by TEST-05-08 (two at once
→ one new revision and one `AWAITING_FEEDBACK`, since CHG-01) and a limit-1 variant (two at once → one 201, one 409).

**Communication.** The client and API share one origin in development through the Vite proxy (`/api`
→ `localhost:3000`), so the cookie stays first-party. In production it is **planned** (Lab 5, §6) that Express also serves the built client from the same
container; Sprint 1 runs the client through the Vite dev server only.

## 2. Data model

```mermaid
erDiagram
  User ||--o{ Session : has
  User ||--o{ TeamMember : "is member"
  User ||--o{ SupervisorAssignment : supervises
  Team ||--o{ TeamMember : has
  Team ||--o{ SupervisorAssignment : "supervised by"
  Team ||--o{ Milestone : has
  Milestone ||--o{ Submission : receives
  User ||--o{ Submission : submits
  Submission ||--o| Feedback : "has (≤1)"
  User ||--o{ Feedback : writes
  Milestone ||--o{ MilestoneChange : "audited by (F-08)"
  Milestone ||--o{ DeadlineExtension : "extended by (F-08)"
  Milestone ||--o| MilestoneScore : "scored (F-11, ≤1)"
  MilestoneScore ||--o{ ScoreChange : "history (F-11)"
```

| Entity | Key fields | Constraints / ownership |
| --- | --- | --- |
| `User` | id, email, name, role (`STUDENT`\|`SUPERVISOR`\|`ADMIN`; `ADMIN` added by F-09, migration `20261128132923_admin_role`, additive only), passwordHash, isActive, createdAt | email unique, lowercase. One role per user (BR-01). |
| `Session` | id (SHA-256 of token), userId, expiresAt, createdAt | FK → User, cascade delete. |
| `Team` | id, name, courseCode, createdAt | (courseCode, name) unique. |
| `TeamMember` | teamId, userId | PK (teamId, userId); only active `STUDENT` users are added (enforced by the application: the seed and, since F-09, `checkAssignable` in `/api/admin`; no DB CHECK; see below). |
| `SupervisorAssignment` | teamId, userId | PK (teamId, userId); only active `SUPERVISOR` users are added (enforced by the application: the seed and, since F-09, `checkAssignable` in `/api/admin`; no DB CHECK; see below). |
| `Milestone` | id, teamId, title, description, deadline (UTC), maxRevisions (1–5), createdById, createdAt, closedAt?, closedById? (F-08) | FK → Team and the creator. A CHECK constraint keeps maxRevisions within 1–5. **UNIQUE (id, teamId)** so submissions can reference the pair. F-08: `deadline` is the effective deadline (the latest extension's `newDeadline`); CHECK `(closedAt IS NULL) = (closedById IS NULL)`, FK closedById → User. |
| `Submission` | id, milestoneId, teamId, revision, title, description, link, submittedById, submittedAt | **UNIQUE (milestoneId, revision)** for NFR-05. teamId is copied from the milestone so scope checks are a single join, and a **composite FK (milestoneId, teamId) → Milestone (id, teamId)** makes the database reject a submission whose teamId differs from its milestone's team, so authorization can never use the wrong team. Never updated or deleted (BR-07). |
| `Feedback` | id, submissionId (unique), supervisorId, body, createdAt | **UNIQUE (submissionId)** for BR-10; FK → Submission keeps the feedback/revision link. |
| `MilestoneChange` (F-08) | id, milestoneId, kind (`EDIT`\|`CLOSE`), field?, oldValue?, newValue?, reason?, changedById, changedAt | FK → Milestone and the supervisor. CHECK: `EDIT` ⇒ field IS NOT NULL and in (`description`, `deadline`), oldValue and newValue NOT NULL, reason NULL; `CLOSE` ⇒ field, oldValue, newValue NULL; reason ≤ 500 characters. Index (milestoneId, changedAt). Never updated or deleted. Migrations `20261128154000_milestone_maintenance` and `20261128154001_milestone_change_field_not_null` (adds the explicit `field IS NOT NULL`). |
| `DeadlineExtension` (F-08) | id, milestoneId, previousDeadline, newDeadline, reason, grantedById, grantedAt | FK → Milestone and the supervisor. CHECK **newDeadline > previousDeadline** (BR-11) and reason 3–500 characters. Index (milestoneId, grantedAt). Never updated or deleted. |
| `MilestoneScore` (F-11) | id, milestoneId (unique), score, releasedAt?, releasedById?, createdAt, updatedAt | FK → Milestone and the releasing supervisor (RESTRICT). CHECK **score 0–100** and **(releasedAt IS NULL) = (releasedById IS NULL)**; one score per milestone. Served by `/api/milestones/:id/score` (a student gets the value only after release, BR-12) and, for supervisors only, in the F-12 CSV export (FR-18), which answers 403 to a student. It is in no other DTO (D-10). |
| `ScoreChange` (F-11) | id, milestoneScoreId, kind (`SET`\|`RELEASE`), oldScore?, newScore?, reason?, afterRelease, changedById, changedAt | CHECK: `SET` ⇒ newScore NOT NULL 0–100, oldScore NULL or 0–100; `RELEASE` ⇒ no values and no reason; reason ≤ 500; **BR-12: afterRelease ⇒ a `SET` with a 3–500 character reason**. afterRelease is set from the locked row (application rule, tested). Never updated or deleted. Migration `20261128164522_milestone_score`. |

**Integrity: database-enforced vs application-enforced.** Enforced by the database: unique e-mail, unique (courseCode, name), membership/assignment primary keys, UNIQUE (milestoneId, revision), the composite FK that ties a submission to its milestone's team, UNIQUE (submissionId) on Feedback, the maxRevisions CHECK, and (F-08) the closed-pair, extension and audit-row CHECKs above. **Enforced by the application only (accepted for Sprint 1, and kept in Sprint 2):** that e-mails are stored lowercase (the database enforces uniqueness only; login and the account helper normalise every e-mail); that team members are `STUDENT` users and assigned supervisors are `SUPERVISOR` users (written only by the seed and, since F-09, by the `/api/admin` member and supervisor routes; those routes call `checkAssignable` inside a transaction that locks the user row (`SELECT … FOR UPDATE`), so only active `STUDENT` / `SUPERVISOR` users are added, never an `ADMIN`, and an add racing a deactivation cannot store an inactive account; no database CHECK can see the user's role from these tables; TEST-09-07, TEST-09-08); that `Milestone.createdById` is an assigned supervisor, `Submission.submittedById` a member and `Feedback.supervisorId` an assigned supervisor (each set from the signed-in user after the scope and role checks, never from the request); and that submissions are never updated or deleted (BR-07: no API route can, and teams/milestones, whose deletion would cascade, are never deleted through the API either). F-08 adds, enforced in code under the milestone row lock (`SELECT … FOR UPDATE`) and covered by tests: `Milestone.deadline` equals the latest extension's `newDeadline`, each extension's `previousDeadline` equals the deadline before it, no submission is accepted after a close, and `MilestoneChange` / `DeadlineExtension` rows are never updated or deleted.

**Setup.** `npx prisma migrate dev` builds the schema from versioned migrations.
`npx prisma db seed` runs `src/seed/demo.ts`, which is idempotent (users upserted by e-mail, teams by
their unique key **(courseCode, name)**, memberships and assignments by their composite primary keys; re-running it also resets the demo accounts' names, roles and passwords to the seed values and re-activates them) and
creates: 2 supervisors, 6 students, 1 course administrator (`admin@coursepm.test`, F-09, in no team), and 3 teams (Team Alpha supervised by Supervisor 1; Team Beta and
Team Gamma supervised by Supervisor 2). Demo passwords come from `SEED_PASSWORD` in `.env` and are
never written in the repository.

F-01 creates the `User`/`Session` migration and uses the account creation helper in `src/seed/demo.ts`
for isolated authentication test fixtures. After F-03 adds the team tables, the single idempotent demo
seed creates the complete set above in one repeatable command.

## 3. UI structure and conventions

| Route | Screen | Roles |
| --- | --- | --- |
| `/login` | Login form | public |
| `/teams` | My teams (cards with member names) | Student, Supervisor |
| `/teams/:teamId` | Team detail: members, milestone list with status badges; **New milestone** button | Student, Supervisor (button for Supervisor only) |
| `/teams/:teamId/milestones/new` | Create milestone form, shown after the team loads (**Team not found** for an out-of-scope team) | Supervisor |
| `/milestones/:milestoneId/revisions` | Compare revisions (F-07): the revision list with a checkbox per row and, for two checked, a side-by-side comparison kept in `?a=&b=` | Student, Supervisor |
| `/teams/:teamId/board` | Progress board (F-10): five read-only columns Not submitted · Submitted · Feedback given · Overdue · Closed (`BOARD_COLUMNS`) with counts and cards linking to `/milestones/:id`; a column title filters to `?state=`, **Show all** clears it; opened from the **Progress board** link on the team page | Student, Supervisor |
| `/summary` | Summary of my teams (F-12): one row per assigned team (milestones, due, on-time rate as a whole percent or "—", overdue, awaiting feedback) and a pooled **All teams** row; non-zero overdue / awaiting counts link to `/teams/:id/board?state=OVERDUE` / `SUBMITTED`; lists of overdue milestones and work waiting for feedback; the table scrolls inside its own container at phone width. A **Summary** link in the top bar for supervisors; other roles see `NoAccess` | Supervisor |
| `/admin` | Course administration (F-09): Teams (New team form, Add member / Add supervisor) and Accounts (role filter, Deactivate with confirmation). Other roles see `NoAccess` | Admin |
| `/milestones/:milestoneId` | Milestone detail: deadline (Bangkok time) with an Open/Closed badge, revisions used / limit, submit form (Student, while open), revision list with feedback, feedback form (Supervisor) | Student, Supervisor |

**Shared behavior (R-02).** A top bar shows the user's name and role and a **Log out** button. A
`RequireAuth` route wrapper sends a user with no session to `/login`, and any 401 from the API while a
page is open (session expired, logged out elsewhere, account deactivated) does the same. Every form disables its submit
button while saving (no duplicate submissions), shows field errors returned from the API next to the
field, and keeps the typed values on error. Every list has a loading spinner, an empty state
("No milestones yet") and an error alert with **Retry**. Times are shown in Asia/Bangkok
(`dd MMM yyyy HH:mm`).

## 4. API conventions

- Base path `/api`, JSON only, resource-oriented paths, plural nouns.
- Success: `200` (read), `201` (create), `204` (logout, no body). A single resource is wrapped under its
  name (`{ "user" }`, `{ "team" }`, `{ "milestone", "team" }`, `{ "submission" }`, `{ "feedback" }`); lists
  are `{ "items": [...] }`.
- Error body is always `{ "error": { "code": "VALIDATION_ERROR", "message": "…", "fields": { "link": "…" } } }`.

| Status | Code | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Field rules failed (BR-05, BR-08, BR-10 length). |
| 400 | `VALIDATION_ERROR` | Malformed JSON body. |
| 401 | `UNAUTHENTICATED` | No session, an expired session, a deleted session, or the session of a deactivated account. |
| 401 | `INVALID_CREDENTIALS` | Login with a wrong password, an unknown e-mail, an inactive account, or a control character in the e-mail or password (one generic message). |
| 403 | `FORBIDDEN` | The record is in scope but the role may not perform the operation (a student creating a milestone or recording feedback). |
| 404 | `NOT_FOUND` | The record does not exist **or** is outside the user's scope (D-03); also any unknown `/api/*` path. |
| 409 | `DEADLINE_PASSED`, `REVISION_LIMIT_REACHED`, `AWAITING_FEEDBACK` (CHG-01), `FEEDBACK_EXISTS` | A business rule rejects the state change (BR-06, BR-07, BR-10). |
| 409 | `CONFLICT` | A concurrent submission kept winning the same revision number through every retry (§1, NFR-05); the client may simply try again. |
| 413 | `PAYLOAD_TOO_LARGE` | The JSON body is over the 100 kB limit. |
| 500 | `INTERNAL_ERROR` | Unexpected; generic message, details only in the server log. |
| 503 | `NOT_READY` | Database unreachable; returned by the public readiness probe only, without connection details. |

Validation happens on the server for every input; client checks are only hints. Unknown body fields
are ignored. IDs in paths are canonical decimal integers from 1 to 2147483647 (the PostgreSQL INT4
maximum); anything else, including `0x1`, `1e0`, `+1`, `01` and larger values, returns 404 `NOT_FOUND`
(Lab 6, Issue #57). Text fields reject control characters as a 400 field error before any query: titles reject
all of them, multi-line descriptions and feedback keep only tab, line feed and carriage return (Lab 6, Issue #63;
PostgreSQL cannot store a NUL byte in text).

**API endpoints** (Sprint 1 contracts in [sprints/sprint-1/](sprints/sprint-1/); readiness added in Lab 5):

| Method & path | Feature |
| --- | --- |
| `GET /api/health` | — |
| `GET /api/ready` | Lab 5 readiness: 200 `{ "status": "ready", "db": "connected" }` when PostgreSQL responds; otherwise 503 `NOT_READY` |
| `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/auth/me` | F-01 |
| `GET /api/teams` · `GET /api/teams/:teamId` | F-03 |
| `GET /api/teams/:teamId/milestones` · `POST /api/teams/:teamId/milestones` · `GET /api/milestones/:milestoneId` | F-04 |
| `GET /api/milestones/:milestoneId/submissions` · `POST /api/milestones/:milestoneId/submissions` | F-05 |
| `PATCH /api/milestones/:milestoneId` · `POST /api/milestones/:milestoneId/extensions` · `POST /api/milestones/:milestoneId/close` · `GET /api/milestones/:milestoneId/history` | F-08 |
| `POST /api/submissions/:submissionId/feedback` | F-06 |
| `GET /api/milestones/:milestoneId/compare?a=&b=` | F-07; read-only, scope 404 → query 400 → revision 404 |
| `GET /api/milestones/:milestoneId/score` · `PUT …/score` · `POST …/score/release` | F-11; scope 404 → role 403 (writes) → shape 400 → milestone row lock → state 409 → relative 400; `Cache-Control: no-store`; a student gets `{ score: null }` until release |
| `GET /api/summary` | F-12 (FR-17); session 401 → role 403 (`SUPERVISOR` only, checked inline: no record to load). 200 `{ generatedAt, totals, teams, overdue, awaitingFeedback }`, `Cache-Control: no-store`. Fixed 6 database calls whatever the number of teams (MAN-12-02). Definitions in the paragraph after this table |
| `GET /api/teams/:teamId/export.csv` | F-12 (FR-18); session 401 → scope 404 → role 403. `text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="coursepm-team-<id>-<YYYYMMDD-HHmm>.csv"` (Bangkok time), `no-store`; UTF-8 BOM, CRLF, RFC 4180 quoting, 20 columns, one row per revision; text cells starting with `= + - @` (after optional blanks), tab or CR get a leading `'` before quoting (OWASP CSV injection) |
| `GET /api/teams/:teamId/board?state=` | F-10; read-only, scope 404 → query 400 (`fields.state`), `Cache-Control: no-store`. Each milestone's `state` is derived per request, never stored, in the precedence CLOSED (`closedAt` set) → FEEDBACK_GIVEN (latest revision has feedback) → SUBMITTED (latest revision has none, the same condition as `awaitingFeedback`) → OVERDUE (no revision, `now > deadline`) → NOT_SUBMITTED (no revision, `now ≤ deadline`, D-05); `deadline` is the effective one after F-08 extensions. `counts` always cover the whole team |
| `GET /api/admin/users` · `GET /api/admin/teams` · `POST /api/admin/teams` · `POST /api/admin/teams/:teamId/members` · `POST /api/admin/teams/:teamId/supervisors` · `POST /api/admin/users/:userId/deactivate` | F-09; `ADMIN` only (403 `FORBIDDEN` otherwise), checked before the path ID because these routes reveal no team work |

**F-12 summary definitions** (pure functions in `server/src/rules/summary.ts`; `now` taken once per request). A milestone is **due** when `now` is past its *original* deadline (before any F-08 extension; inclusive, D-05), except a milestone closed early with no revision. It is **on time** when revision 1 was submitted at or before the original deadline: work accepted only because of an extension counts as late (D-06). The **on-time rate** is on-time ÷ due, rounded half up to 4 decimals, `null` when nothing is due; the totals row is **pooled** (sum ÷ sum), not an average of team rates. **Overdue** and **awaiting feedback** are the F-10 states `OVERDUE` and `SUBMITTED`. Full table: [sprints/sprint-3/F-12-summary-export.md](sprints/sprint-3/F-12-summary-export.md).

## 5. Roles, permissions and authentication

**Role / permission matrix.** "Own team" = a team the student belongs to; "assigned team" = a team the
supervisor is assigned to. ✗ outside scope → 404; ✗ wrong role on an accessible record → 403. The
**Administrator** column is F-09 (FR-14, contract revised 2026-11-28 in PR #76, implemented in Issue #78): an
administrator manages teams and accounts but never sees team work, because `teamScopeWhere` matches no
team for `ADMIN`. In Sprint 1 teams and accounts came only from the seed (D-04).

| Operation | Student | Supervisor | Administrator (Sprint 2) | Unauthenticated |
| --- | --- | --- | --- | --- |
| Log in | ✓ | ✓ | ✓ | ✓ |
| View own identity (`GET /api/auth/me`) | ✓ | ✓ | ✓ | 401 |
| Log out (`POST /api/auth/logout`) | ✓ (204, session deleted) | ✓ (204, session deleted) | ✓ (204, session deleted) | 204 (nothing to delete; idempotent) |
| List teams | own teams only | assigned teams only | none on `GET /api/teams` (empty list); all teams with members on `GET /api/admin/teams` | 401 |
| View team + members | own team | assigned team | 404 on `GET /api/teams/:id`; members only through `/api/admin/teams` | 401 |
| List / view milestones | own team | assigned team | 404 (no team in scope) | 401 |
| Create milestone | 403 | assigned team only | 404 (no team in scope) | 401 |
| Submit / resubmit | own team, before the deadline, within the limit, after feedback on the previous revision (CHG-01) | 403 | 404 (no team in scope) | 401 |
| View submissions | own team | assigned team | 404 | 401 |
| Record feedback | 403 | assigned team only, one per revision | 404 | 401 |
| View feedback | own team | assigned team | 404 | 401 |
| Create teams, assign students/supervisors | 403 | 403 | ✓ (active students as members, active supervisors as supervisors; never an `ADMIN`) | 401 |
| View the cross-team summary (`GET /api/summary`) | 403 | assigned teams only | 403 | 401 |
| Export a team record as CSV | 403 (own team; 404 otherwise) | assigned team only | 404 (no team in scope) | 401 |
| Deactivate an account | 403 | 403 | ✓ Student or Supervisor accounts only (not an `ADMIN`, so not their own); re-activation is not in Sprint 2 | 401 |

**Account deactivation (`isActive`).** Sprint 1 already enforces it: an inactive account cannot log in
(the same 401 `INVALID_CREDENTIALS` as a wrong password, so it reveals nothing), and every request
re-reads the session's user, so an existing session of a deactivated user is **rejected on the next
authenticated request** (401). From Sprint 2, the deactivation action (F-09) also **deletes all of that
user's sessions immediately**, so the account is signed out everywhere at once rather than at its next
request.

**Credentials and sessions.**
- Passwords are hashed with **scrypt** (`node:crypto`, N=16384, r=8, p=1, 16-byte random salt, 64-byte
  key), stored as `scrypt$N$r$p$salt$key`, and compared in constant time. Login against an unknown
  e-mail still runs a dummy hash, so response time doesn't reveal which accounts exist. An e-mail or
  password containing a control character (U+0000–U+001F, U+007F) is never looked up: PostgreSQL rejects
  a NUL byte in a text query, and scrypt's HMAC zero-pads the key, so `pw` and `pw` + NUL would derive the
  same hash. Such a login verifies against the dummy hash and gets the generic 401 (Lab 6, Issue #58).
- On login, the server makes a 32-byte random token, stores only its SHA-256 hash in `Session` with
  `expiresAt = now + 8 h`, and sets the cookie `cpm_session` (`HttpOnly`, `SameSite=Lax`, `Path=/`,
  `Secure` when `NODE_ENV=production`).
- `GET /api/auth/me` returns `{ "user": { id, name, email, role } }` for the current session (login
  returns the same shape). Logging in again from the same browser replaces its previous session.
- Logout deletes the session row and clears the cookie; reusing the old cookie returns 401. Logout
  without a session also answers 204, so it is safe to call twice (NFR-01 exception). An expired
  session is deleted when it is next seen.
- The role always comes from the database row of the session's user, **never from the request**.

## 6. Configuration and delivery design

| Variable | Purpose | Example (illustrative; the real templates are `server/.env.example` for Node and the root `.env.example` for Docker Compose) |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL connection | `postgresql://USER:PASSWORD@localhost:5432/coursepm?schema=public` |
| `DATABASE_URL_TEST` | Separate database for automated tests | `postgresql://USER:PASSWORD@localhost:5432/coursepm_test?schema=public` |
| `PORT` | API port | `3000` |
| `NODE_ENV` | `development` / `test` / `production` | `development` |
| `SESSION_TTL_HOURS` | Session lifetime | `8` |
| `SEED_PASSWORD` | Password given to the seeded demo accounts | *(choose locally; never committed)* |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Docker Compose only: the PostgreSQL container's account and database; Compose builds `DATABASE_URL` from them | `coursepm` / *(placeholder)* / `coursepm` |
| `APP_PORT` | Docker Compose only: host port for the app | `3000` |

Real `.env` files are git-ignored and excluded from the Docker build context; only the two `.env.example` templates are committed. No secret is ever sent to the client
bundle.

**Container and GCP deployment (Lab 5).** A multi-stage `Dockerfile` builds the client and the
server into one Node image. Locally, `docker-compose.yml` runs the same flow: `db` → `migrate`
(`prisma migrate deploy` + seed, exits 0) → `app`. The server handles `SIGTERM` by closing the HTTP
server, letting open requests finish and disconnecting Prisma, with an 8 s limit inside the 10 s
grace period of Docker and Cloud Run. A separate Cloud Run job runs `prisma migrate deploy` and the idempotent
demo seed before the service is updated; application containers only serve `/api` and the static client.
If migration fails, the release stops before updating the service. **Cloud Run** runs the container;
**Cloud SQL for PostgreSQL** holds the data
(durable across restarts and redeploys); **Secret Manager** supplies `DATABASE_URL`; **Artifact
Registry** stores the images; GitHub Actions runs build + tests on each PR and deploys `main`. Stateless
containers work because sessions live in the database, not in memory.
