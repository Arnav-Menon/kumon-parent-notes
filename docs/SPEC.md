# Parent Notes: spec (v1.1, 2026-12-03)

A notes app for the Natomas and Folsom Kumon centers. Staff call a family (outside the app), write one note per child, and the app keeps the history, lists the families that are due in a Notifications tab, and uses an LLM to tag and summarize the notes.

Only one item is open: the meaning of the level columns (§8). Everything else is decided.

## 1. Decisions

| Topic | Decision |
|---|---|
| Form | Standalone web app; desktop first, mobile layout later |
| Stack | Vite + React + TypeScript, Recharts for charts |
| Hosting | GitHub Pages, public repo, default `<user>.github.io/<repo>` address |
| Data | Firebase (Firestore + Auth). **No student data is ever committed to the repo** |
| AI | Cheapest Gemini Flash-Lite model on Vertex AI, called through a small Cloud Run endpoint (the key never reaches the browser) |
| Scope | Natomas + Folsom only |
| Calling | Not built in. The phone is shown with a copy button |
| Contacts | The one phone and email on each row = the parent's |
| Access | Open to all staff: no roles, everyone sees and edits everything (see §6 for the sign-in requirement) |
| Notes | **One call per family, one note per child.** Free text; the AI suggests the tags |
| Reminders | A Notifications tab inside the site. **No emails or texts, ever** |
| Cadence | A family is due after **14 days** with no real conversation (configurable 14–28 later) |
| No answer | Logged, but **does not reset** the 14-day clock |
| Extra fields | Paper/tablet per student; parent requests tracked as open to-dos |
| Sheet | `Students.xlsx` is imported once; after that the app is the source of truth |

## 2. Importing the sheet (one-time)

Source: the Natomas and Folsom tabs of `Students.xlsx` (Sheet3 = staff list, not imported).

- Students: enroll date (convert from the Excel serial), last and first name, email, phone (normalize to `+1XXXXXXXXXX`, strip hidden characters), center = tab name.
- Families: students with the same normalized phone are grouped into one family.
- Notes: call round 1 (`Calls` + `Comments`, cols P/Q) and round 2 (R/S) become dated notes.
  - Parse `12/01/26 - phone` / `11/12 in person` into a date and a type. A year that's missing defaults to 2026.
  - "Called - didn't pick up" becomes a **No answer** note.
  - Rows it can't parse land in an import review list; they are never dropped silently.
- Level columns G–N: imported as raw text into `levels`, hidden in the UI until §8 is answered.
- The importer runs in the browser (the owner picks the file), shows a preview with counts, then writes to Firestore. It can be re-run to update existing students (matched on name + phone) without duplicating them.

## 3. Screens

### 3.1 Families (home)
- A list of families with each child's name, center, subjects and paper/tablet.
- Columns: last real conversation (date + AI one-liner), days since, status.
- Status: **Due** (14+ days, or never) · **Tried** (only no-answers since it became due) · **OK**.
- Search across names, phone and note text; filter by center and status; sort by most overdue.

### 3.2 Family page
- The parent's phone/email with a copy button, plus the children (tabs or columns).
- **Log a call** (the main action):
  1. Outcome: **Talked** / **No answer** / Left message. Also In person, Text and Email, which count as Talked.
  2. Talked: one text box per child, with template buttons to prefill ("All good: happy with amount and difficulty of work", "Concern", "Parent request").
  3. No answer: a single click logs it for the family; no text needed.
  4. Save, then the AI suggests tags, sentiment and any requests for each note. These show as chips the user can remove; nothing is required.
- Timeline per child: every note, newest first, with author, time and tags. Notes are editable, with "edited" shown.
- An AI summary card per child: where things stand, recurring themes, open requests (on demand, cached).
- Open requests: a list with a "Mark done" action.
- Snooze the family until a date (e.g. "on vacation until Jan 5").

### 3.3 Notifications
Computed live from the data; nothing is sent anywhere.
- **Due now**: families past 14 days, most overdue first, with "tried N times" shown.
- **Never contacted** families.
- **Open parent requests** older than 7 days.
- **Repeated no-answers**: 3+ in a row, as a hint to try a text or ask at pickup.
- **Repeated concerns**: 2+ concern-sentiment notes in a row for a child.
- A badge count on the tab. Each item links to the family page. Each person can dismiss an item for a day; it comes back if it's still true.

### 3.4 Insights
- Coverage: % of families with a real conversation in the last 14 days, by center, as a weekly trend.
- Sentiment mix over time (positive / neutral / concern, from the AI).
- Top themes: tag counts (work amount, difficulty, habits, independence, tablet, test results, requests), filterable by center and date range.
- Notes logged per staff member per week.
- **"What are parents saying?"**: an AI digest for a chosen center and date range, giving themes with counts and links to the source notes. Generated on demand and cached.

### 3.5 Students and admin
- Add, edit and archive students (archived ones keep their history and are hidden from lists).
- Edit family grouping (merge/split).
- Import (§2) and export everything to CSV/xlsx.
- Settings: cadence days (default 14), templates, the staff email allow-list.

## 4. Data model (Firestore)

The source of truth is [`shared/src/types.ts`](../shared/src/types.ts), with validation in [`firestore.rules`](../firestore.rules). Collections:
- `families`
- `students`
- `calls`: one per family contact
- `notes`: one per child per call
- `requests`
- `settings/app`
- `config/access`: the staff allow-list
- `summaries`: cached AI output
- `dismissals/{email}`

- `lastTalkedAt` and `lastAttemptAt` on a family are derived from its calls (`summarizeCalls`). A no-answer or left-message call updates only `lastAttemptAt`.
- Due = no conversation for `cadenceDays` (14), not snoozed. A no-answer after the family becomes due marks it **Tried**, not OK.
- IDs from the import are deterministic hashes, so a re-import updates records instead of duplicating them.

## 5. AI service

- A Cloud Run service (`parent-notes-ai`), with its own GCP/Firebase project so parent data stays apart from the grader.
- It verifies the caller's Firebase ID token and allow-listed email before doing anything.
- Endpoints:
  - `POST /tag`: note text → `{tags[], sentiment, requests[]}`
  - `POST /summarize`: a student's notes → summary
  - `POST /digest`: notes for a center and date range → themes with note IDs
- Model: the cheapest Gemini Flash-Lite model on Vertex at build time, with structured JSON output and a fixed tag vocabulary. Expected cost: well under $1/month at this volume.
- Notes are sent with first names only. Phone and email never go to the model.

## 6. Security

The code and site are public, so the data protection lives entirely in Firebase:
- **Sign-in with Google is required.** "Open access" means every allow-listed staff member sees and edits everything, not that the data is public.
- Firestore security rules allow reads and writes only for authenticated users whose email is in `settings/app.allowed_emails`. The owner email is set at deploy time.
- The Firebase web config in the repo is fine to publish; the rules are what protect the data.
- `Students.xlsx` and any exports stay out of the repo (`.gitignore` blocks `*.xlsx` and `*.csv`).

## 7. Build phases

- **v0.1**: Firebase project and rules, Google sign-in, importer, Families list, Family page with call logging and per-child notes, Notifications tab, CSV export, GitHub Pages deploy through Actions.
- **v0.2**: AI service (tagging + summaries), open requests, snooze, Insights charts.
- **v0.3**: AI digest, settings UI (cadence, templates), mobile layout.

## 8. Open

- **Level columns** (`KIS / ASHR1 / ASH2 / ASHR3 or above`, the Feb 1, 2027 date, `Met`): waiting on the instructor. They're imported raw for now and shown nowhere until the meaning is known.
- **Repeated names**: a few rows repeat a student's name in the same center, usually with the same enroll date but a different phone or email (likely one row per parent). The importer keeps them as separate students and lists them for review. Should they merge into one child whose family has two contacts?
