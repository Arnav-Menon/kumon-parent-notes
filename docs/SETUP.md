# Setup and deploy

## Current deployment (2026-12-03)

| | |
|---|---|
| Project | `kumon-parent-notes-1818` (Firebase + GCP, billing linked) |
| Firestore | `(default)`, us-west1. Rules and indexes deployed |
| Staff list | `config/access`: 1 email (owner) |
| Web app | Firebase app `1:555079612097:web:1327d6684e909056f08640` |
| AI service | `https://parent-notes-ai-555079612097.us-west1.run.app` (Cloud Run, us-west1, max 2 instances, SA `parent-notes-ai@…`) |
| Allowed origins | `https://arnav-menon.github.io`, `http://localhost:5173` |
| Sign-in | Google enabled; authorized domains: localhost, the two Firebase domains, `arnav-menon.github.io` (set through the Identity Toolkit API) |

The steps below are what was run; repeat them only to rebuild. Logs: [LOGGING.md](LOGGING.md).

Placeholders: `PROJECT` = `kumon-parent-notes-1818`, `SITE` = `https://arnav-menon.github.io`.

If the Firebase CLI says the caller lacks `serviceusage.services.use`, your gcloud application-default credentials are billing another project. Prefix the command with `GOOGLE_CLOUD_QUOTA_PROJECT=PROJECT`.

## 1. Project (Firebase + GCP, one project)

A separate project from the grader, so parent data, IAM and logs stay apart.

```bash
gcloud projects create PROJECT --name "Kumon Parent Notes"
gcloud billing projects link PROJECT --billing-account <same account as the grader>
gcloud services enable firestore.googleapis.com run.googleapis.com aiplatform.googleapis.com \
  cloudbuild.googleapis.com artifactregistry.googleapis.com identitytoolkit.googleapis.com --project PROJECT
npx firebase projects:addfirebase PROJECT
npx firebase firestore:databases:create "(default)" --location us-west1 --project PROJECT   # location is permanent
```

Billing is needed for Cloud Run and Vertex. Firestore and Auth stay inside the free quota at this size.

## 2. Sign-in (console, one time)

Firebase console → Authentication → Sign-in method → **Google** → Enable.
Then Authentication → Settings → Authorized domains → add `<your-github-user>.github.io`.

## 3. Rules and staff list

```bash
echo '{"projects":{"default":"PROJECT"}}' > .firebaserc      # gitignored
npx firebase deploy --only firestore:rules,firestore:indexes
gcloud auth application-default login
npm run grant -- --project PROJECT you@gmail.com coworker@gmail.com
```

Until an email is on the list, that person can sign in but sees nothing.

## 4. AI service (Cloud Run)

```bash
gcloud iam service-accounts create parent-notes-ai --project PROJECT
for role in roles/aiplatform.user roles/datastore.viewer; do
  gcloud projects add-iam-policy-binding PROJECT \
    --member serviceAccount:parent-notes-ai@PROJECT.iam.gserviceaccount.com --role $role
done
gcloud run deploy parent-notes-ai --source . --project PROJECT --region us-west1 \
  --service-account parent-notes-ai@PROJECT.iam.gserviceaccount.com \
  --allow-unauthenticated \
  --set-env-vars GOOGLE_CLOUD_PROJECT=PROJECT,ALLOWED_ORIGINS=SITE,GEMINI_MODEL=gemini-3.5-flash-lite \
  --max-instances 2 --memory 512Mi
```

`--allow-unauthenticated` is required because the browser calls the service directly. The service itself rejects anyone without a valid Firebase sign-in on the staff list. It also accepts only `ALLOWED_ORIGINS` and caps each person at 120 AI calls an hour.

Check: `curl https://<service-url>/health` should print the model; `POST /tag` without sign-in should return 401.

## 5. Web app (later)

The frontend (Vite + React) will read the Firebase web config and the AI service URL from build-time env vars. The Firebase web config is public by design: the rules protect the data. GitHub Actions builds it and publishes to Pages.

## Local development

```bash
npm install
npm test             # shared logic, importer, AI service
npm run test:rules   # security rules on the Firestore emulator (needs Java 21: brew install openjdk@21)
npm run typecheck
npm run import:check -- ~/Downloads/Students.xlsx   # dry-run the importer; prints counts only
```

## Firebase API key

The browser key is **not** in the repo. It's stored as the GitHub Actions secret `FIREBASE_API_KEY`, which the deploy workflow injects at build time. For local development it goes in `web/.env.local` (git-ignored) as `VITE_FIREBASE_API_KEY=...`.

It still ends up in the published JavaScript, as every Firebase web key does, so it's locked down instead of hidden:
- HTTP referrers: `https://arnav-menon.github.io/*`, `http://localhost:5173/*`, `https://kumon-parent-notes-1818.firebaseapp.com/*` (the sign-in handler).
- APIs: Identity Toolkit, Secure Token, Firestore, Firebase Installations only.

The data is protected by Google sign-in plus `firestore.rules` and the staff list, not by the key.

To rotate: create a key with the same restrictions (`gcloud services api-keys create ...`), update the secret (`gh secret set FIREBASE_API_KEY`) and `web/.env.local`, redeploy, then delete the old key. The first key was rotated on 2026-12-03, after it had been committed in the first push.
