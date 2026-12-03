# Logging and debugging

Everything lands in Cloud Logging for project `kumon-parent-notes-1818`. Phone numbers are masked to `***-***-1234` in every log line.

## What gets logged

| Source | `jsonPayload.component` | What |
|---|---|---|
| AI service, per request | `ai-service` | One line per request. `message` is `POST /tag 200 812ms`. It carries `requestId`, `user` (email), `route`, `latencyMs`, `origin`, `input` (sizes only), `result` (tags, sentiment, counts) and `usage` (model tokens). `httpRequest` is promoted to the entry's request fields |
| AI service, per model call | `ai-service` | `model call`, with model, ms, token usage and finishReason |
| AI service, refusals | `ai-service` | WARNING with `authReason`: `missing_token`, `invalid_token`, `unverified_email`, `not_on_staff_list` or `allow_list_unavailable` |
| AI service, failures | `ai-service` | ERROR with `error.name/message/stack/detail`, plus `requestBody` (first 4 KB) for replaying the input. `ModelError.detail.stage` says where it broke: `auth`, `fetch`, `http`, `decode`, `candidates`, `finish` or `parse`. For `http`, it adds the Vertex status and body |
| AI service, lifecycle | `ai-service` | `started` (config), `SIGTERM`, `unhandled promise rejection`, `uncaught exception` (CRITICAL) |
| Web app | `web` | Errors and events the site reports to `POST /log`: `event`, `error.message/stack`, `page`, `appVersion`, `context`, `reportedBy` (email, or `ip:` when signed out) |

Every response carries an `X-Request-Id` header, and error bodies include `requestId`. The web app shows it in error messages, so "it failed, ID 28e38827" leads straight to the log line. ERROR entries with a stack are grouped automatically in **Error Reporting**.

## Queries

```bash
P=kumon-parent-notes-1818

# Everything from the last hour, newest first
gcloud logging read 'resource.labels.service_name="parent-notes-ai"' --project $P --freshness 1h --limit 50

# One request by ID (from an error message)
gcloud logging read 'jsonPayload.requestId="28e38827"' --project $P --freshness 7d

# Errors only
gcloud logging read 'resource.labels.service_name="parent-notes-ai" AND severity>=ERROR' --project $P --freshness 1d

# Why someone can't use AI features
gcloud logging read 'jsonPayload.authReason:*' --project $P --freshness 1d --format='value(timestamp,jsonPayload.user,jsonPayload.authReason)'

# Errors reported by the website
gcloud logging read 'jsonPayload.component="web" AND severity>=WARNING' --project $P --freshness 1d

# Model token usage (cost check)
gcloud logging read 'jsonPayload.message="model call"' --project $P --freshness 7d --format='value(jsonPayload.usage.input,jsonPayload.usage.output)'
```

Console: Logs Explorer → filter `resource.labels.service_name="parent-notes-ai"`. Error Reporting groups crashes and model failures.

Firestore permission errors happen in the browser. The web app reports them to `/log` with event names like `note.save`, so they show up under `component="web"` too.
