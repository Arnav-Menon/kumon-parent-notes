# Touchbase

Parent call notes for the Natomas and Folsom Kumon centers (repo name: kumon-parent-notes).

A notes app for the Natomas and Folsom Kumon centers. Staff call a family, write one note per child, and the app keeps the history. It lists families that haven't been talked to in 14 days in a Notifications tab, and uses AI to tag and summarize notes.

- Spec: [docs/SPEC.md](docs/SPEC.md)
- Setup and deploy: [docs/SETUP.md](docs/SETUP.md)
- Logging and debugging: [docs/LOGGING.md](docs/LOGGING.md)

**This repo is public. Never commit student data.** `.gitignore` blocks `.xlsx`/`.csv` files, and all data lives in Firestore behind Google sign-in and a staff allow-list.

## Layout

| Path | What |
|---|---|
| `shared/src` | Types, phone normalization, due/notification logic, `.xlsx` reader and sheet importer. Runs in the browser and Node |
| `firestore.rules` | Security rules: staff-only, validated writes, no hard deletes of students/requests |
| `ai-service/` | Cloud Run service: `/tag`, `/summarize`, `/digest` on Gemini Flash-Lite (Vertex), Firebase-token auth |
| `rules-test/` | Rules tests on the Firestore emulator |
| `scripts/` | `import-check` (dry-run the importer, counts only), `grant-access` (add staff emails) |
| `web/` | The site: Vite + React + TypeScript, Firebase. Design in [docs/DESIGN.md](docs/DESIGN.md) |

## Status

- Backend logic, rules and AI service are built and tested locally (`npm test`, `npm run test:rules`).
- Deployed to `kumon-parent-notes-1818`: Firestore rules and indexes, staff list, and the AI service on Cloud Run. See [docs/SETUP.md](docs/SETUP.md).
- Frontend: built (Families, family page with call logging, calling mode, Reminders, Insights, Settings with the sheet importer). Not deployed yet.

## Try it locally

`npm run demo` starts the local Firebase emulators with made-up families and canned AI answers, then opens the site at http://localhost:5173. It never touches the real project.
