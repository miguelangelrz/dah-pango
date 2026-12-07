# Dah Pango

Web app for Dah Pango, a hip hop, house and dancehall academy in Bogotá: who is in which class, what happened in each session, change requests and makeups, plus the public landing page. Phones and tablets first, browser only (no installable app).

The design doc holds the full agreed rules: https://claude.ai/artifact/EFYbDVsgnwKkwXXUhp72pn. When a rule here and the code disagree, ask before changing either.

## Vocabulary

UI text is Spanish only; code, comments and commits are English.

| UI (es) | Code (en) | Notes |
| --- | --- | --- |
| Programa | `program` | En Rouge (dancehall + acrobatics), At My House (hip hop, house, conditioning). One director each. |
| Línea | `track` | A group of clases inside a programa. One clase can sit in several líneas. |
| Clase | `course` | `kind`: `weekly` (with `course_slot` rows) or `special` (one-off dates). `modality`: `on_site` (default) or `online`. A clase with no programa is a general (academy-wide) clase led by a director. |
| Sesión | `session` | One dated occurrence of a clase. `status`: `scheduled`, `cancelled`, `rescheduled`. |
| Semestre | `term` | Start and end set by hand. 2026-2 seed: 2026-07-06 to 2026-12-20. |
| Bloque | `block` | 4 weeks from the term start, same dates academy-wide. Payment is due before the 10th of each month. |
| Inscripción | `enrollment` | In a línea or a single clase. Starts any day, always ends with the term. |
| Reposición | `makeup` | Balance kept in `makeup_ledger`. |

## Business rules

- Roles (`role_grant`): `student`, `teacher`, `director`, plus the app-only `admin` (super admin: every director permission, no clases). Directors are superadmins and are also teachers. Check what someone may do with `can(roles, permission)` from `packages/domain/src/roles.ts`, not by role names. One person can be student and teacher. Guest teachers may exist with only a name; a director then takes their attendance.
- Login is document number (`CC`, `TI`, `CE`, `PA`) + password, no verification yet. Phone is required for everyone, walk-ins included.
- On first login everyone accepts the Términos y condiciones and the data policy (Ley 1581 de 2012), versioned in `legal_document`; acceptance goes in `consent` with date and device, and a new version asks again. Minors (`TI`) need a guardian to accept, saving the guardian's name, document and phone.
- Students request enrollments, changes and makeups; a director can edit (e.g. the start date), then approves or denies. Cancelling a clase needs no approval: the student picks the date from which they leave its list (no cancelling a whole programa). No class size limits. A student's clases must not overlap in time (`findOverlaps`).
- Attendance states: `present` (Asistió), `absent` (Falta), `excused` (Falta con aviso, earns a makeup credit), `makeup` (Reposición, uses one). Origins: `enrolled`, `makeup`, `walk_in`, `signup` (signed up ahead for a special clase: only `present` or `absent`).
- Students can send an absence notice until 24 h before the session; a teacher can mark `excused` any time before the lock. `present`, `absent` and `makeup`, and adding makeups or walk-ins, only from the session's start time (`markProblem`, `addPersonProblem`). A makeup or walk-in added by mistake can be removed until the lock.
- Lock: 24 h after the session ends. Unmarked rows become `absent`, and nobody can edit after it, directors included.
- Teachers take attendance, can hand a session to a substitute, add a student as a makeup, and add walk-ins (marked present; their history joins their account later by document number).
- Only directors cancel a session (everyone on the list gets a credit) or reschedule it (students send notice if it clashes).
- Makeups stay in the same programa or a general clase, never expire, and the balance can go negative. A makeup in a general clase settles the most recent `excused` credit and counts against that programa (`programForGeneralMakeup`).
- Special clases have their own attendance, may or may not belong to a programa, and welcome outside people who sign up ahead or are added at the door. No reposiciones are earned or used in them.

## Repo layout

```text
apps/web          Next.js: landing at (landing)/, app under (app)/app
apps/api          Fastify API
packages/domain   Pure business rules with Vitest tests (attendance, blocks, makeups, schedule, dates)
packages/db       Drizzle schema, migrations, 2026-2 seed
packages/contracts Zod schemas shared by web and API
packages/config   Base tsconfig
infra             Docker Compose (dev and prod), Caddy, backups
```

Built: document + password login, sign-up, first-login consent (`apps/api/src/auth`, web `/ingresar`, `/registro`, `/terminos`). Director accounts and password resets: `pnpm account --document CC:123 --name ... --phone ... --password ... [--director <program-slug>] [--admin]`.

Built: academy configuration for directors and super admins (`apps/api/src/admin`, web `/app/configuracion`): semestres, bloques, weekly slots and durations. Changes re-sync only sesiones that haven't started (`syncSessions` in `packages/domain/src/calendar.ts`); sesiones with records are kept.

Built: attendance for teachers, directors and super admins (`apps/api/src/attendance`, web `/app/asistencia`): the day's sesiones and open ones still to mark, marking, makeups (debit the clase's programa, or `ledgerProgram` for general clases), walk-ins (matched by document), handing a sesión to another teacher or a guest (logged in `session_handoff`). The lock job (`lockDueSessions`) runs every 10 minutes and before attendance is shown; it stamps `session.locked_at`.

Built: Mis clases for students (`apps/api/src/student`, web `/app/clases`): the next three days with clases (skipping empty days, paged with `?from=`; API `GET /student/sessions`, `/student/history`, `/student/makeup-balances`), a small makeup balance per programa, the semestre's history, and "No voy" absence notices until 24 h before (`noticeProblem`: marks `excused` with source `notice` and earns a credit).

Built: Mis programas for students (`apps/api/src/student/program-routes.ts`, web `/app/programas`): the student's weekly clases grouped by programa (líneas stay internal), requests to add or change a clase (`POST /student/enrollment-requests/{join,swap}`, stored in `enrollment_request` with `replaces_course_id`; the director approves), clase options as cards with clashes shown disabled (`GET /student/course-options`), and cancelling a clase right away without approval from a date the student picks (`POST /student/courses/:id/leave`, `planLeave`: today at the earliest, tomorrow once today's sesión started; leaving one clase of a línea closes the línea and keeps its other clases as single-clase inscripciones). There is no cancelling a whole programa: students cancel clase by clase. An inscripción closed before it started ends the day before `valid_from`.

Built: Mis solicitudes for students (web `/app/solicitudes`, API `GET /student/enrollment-requests`): the semestre's requests to add or change a clase, pending first, with the director's answer (`reply`, `approved_start`, `reviewed_at`), and withdrawing a pending one (`POST /student/enrollment-requests/:id/withdraw`).

Built: request review for directors and super admins (`apps/api/src/review`, web `/app/revision`, permission `review_requests`): this semestre's pending requests (`GET /director/enrollment-requests?list=pending|reviewed`) with the student, the clase that leaves and the one that comes in, clashes, and the start days allowed (`earliestApprovedStart`, `approvedStartProblem`). Approving (`POST .../:id/approve` with `startsOn` and an optional `reply`) writes one `enrollment_change` with `request_id`, closes the replaced clase the day before (a línea keeps its other clases, as in `planLeave`) and opens a single-clase inscripción until the end of the semestre. Denying (`POST .../:id/deny`) changes no clases. Every director sees every programa's requests, with a programa filter.

Built: makeup requests (`apps/api/src/makeups`, web `/app/reposiciones/pedir`, Mis solicitudes and Revisión): a student picks a sesión of the next two weeks in one of their programas (enrolled, or with credits: `makeupProgramIds`) or a general clase, until it starts (`makeupRequestProblem`; clashes with their own sesiones, except ones they marked "No voy"). `makeup_request.program_id` is the programa the credit comes from (`ledgerProgram` for general clases). A director approves until the sesión ends (`makeupApprovalProblem`) or denies; approved requests put the student on the sesión's list unmarked with origin `makeup` (`rostersOf`), and the credit is used only when the teacher marks Reposición. A teacher can't remove an approved makeup; they mark Falta. One live (pending or approved) request per student and sesión.

Demo seed logins (password `dahpango123`): director CC 1000000002 (Jose Luis Cuesta), teacher CC 1000000001, teacher and student CC 1000000003, students CC 1000000100 to 1000000129 and TI 1100000130 to 1100000135. It also makes requests to add or change a clase and makeup requests, pending and answered (`packages/db/src/seed-requests.ts`); CC 1000000100 has some of each. Special clases (`seed-special.ts`): upcoming ones on weekends, one weekday evening that clashes with some students, one online, two with guest teachers, and a past one with its list marked; CC 1000000100 is signed up to none, so they can try it.

Built: Reposiciones for students (web `/app/reposiciones`, API `GET /student/makeup-movements`): the balance per programa, approved upcoming makeups, and every ledger movement newest first with the balance it left (`runningBalances`, `LEDGER_REASON_LABELS`), one programa at a time.

Built: terms and data policy versions (`apps/api/src/legal`, web `/legales` public and `/app/configuracion/legales`): anyone reads the current versions (`GET /legal-documents/current`), a logged-in person sees when they or their guardian accepted (`GET /auth/consents`), directors and super admins publish a new version (`POST /admin/legal-documents`, `legalVersionProblem`) and see how many accounts accepted each one. Publishing takes effect at once: everyone, the director included, is sent to `/terminos`, which says it's an update (`acceptedVersion`, `previouslyAcceptedVersion`) and pre-fills a minor's last guardian (`GET /auth/guardian`).

Built: special clases (`apps/api/src/special`, web `/app/especiales` for students and `/app/especiales/gestion` for directors, permission `manage_classes`): a `course` of kind `special` with one `session` inside a semestre (`specialTimingProblem`), taught by an academy teacher or a new guest known by name. Directors create and edit them until they start (`specialEditProblem`; a new teacher is logged in `session_handoff`). Students sign up until the start, without clashes with their own sesiones except ones marked "No voy" (`signupProblem`), and take their name off until the start (`cancelSignupProblem`); `special_signup` keeps cancelled rows. Sign-ups join the sesión's list with origin `signup` (`rostersOf`) and show in Mis clases; anyone else joins at the door as a walk-in. No makeups can be added to a special clase. `/admin/courses` lists weekly clases only.

Not built yet: cancel/reschedule screens, creating or editing weekly clases themselves (title, teacher, líneas), sign-ups ahead by people without an account (public page, or a director adding them).

## Commands

Node 22, pnpm 10, Docker (or a local Postgres 16). Copy `.env.example` to `.env` at the root.

```sh
pnpm install
pnpm db:up          # Postgres in Docker
pnpm db:migrate
pnpm db:seed        # 2026-2: 2 programas, 8 líneas, 15 clases and their sesiones, plus demo people and requests (--no-demo to skip; never in production)
pnpm dev            # web :3000, API :4000
pnpm typecheck && pnpm test   # run before pushing; CI also builds web
```

## Conventions

- Business rules belong in `packages/domain` as pure functions with tests; the API calls them and DB triggers back them up (`0001_rules_triggers.sql`).
- History is never overwritten: close and reopen enrollments, log every attendance write in `attendance_event`, keep makeups as a ledger, keep consents append-only. Every enrollment change is recorded in `enrollment_change`.
- Times are America/Bogota (UTC−5, no DST). Store calendar days as `date` and instants as `timestamptz`; use the helpers in `packages/domain/src/dates.ts`.
- After editing `packages/db/src/schema.ts`, run `pnpm db:generate`; hand-written SQL goes in a `--custom` migration.
- Web UI uses daisyUI 5 classes (`btn`, `input`, `select`, `card`...) with the `dahpango` theme defined in `apps/web/app/globals.css`; shared form pieces live in `apps/web/components/form.tsx`.
- Deployment target is one small VPS with `infra/docker-compose.yml` and Caddy. No AWS.
