# Magnetic Integrations API — example integration

A complete, runnable example of connecting an existing application to the
[Magnetic Integrations API](https://integrations.magnetictax.com/): create clients,
upload their documents, submit them for preparation, and receive status updates by
webhook — all without changing the host application's own data model.

The repository is two things side by side:

- **A small "partner console" app** (`apps/`) that stands in for *your* existing product —
  it manages clients and submissions in its own local store, and knows nothing about Magnetic.
- **An integration layer** (`apps/api/src/integrations/`, plus one seam in `services/submissions.js`
  and the console's `extensions.js`) that sends those submissions to Magnetic.

The point of the example is the second part, and how little of the first it has to touch.
You can lift the `integrations/` folder and the single seam into your own app and follow the
same shape.

## How the integration works

### One seam, base app untouched

When a submission is finalized, the base app calls a single function — `sendToMagnetic()` in
`apps/api/src/services/submissions.js`. Everything Magnetic-specific hangs off that one call.
The base app's records are never modified: a submission sent to Magnetic is byte-for-byte
identical to one the base app produces on its own. The remote IDs and status live in a separate
`magnetic-links.json`, so removing the integration leaves your data exactly as it was.

### The mapping

Magnetic's model is client-centric: documents are uploaded against a **client**, and a
**submission** takes whichever of that client's finalized documents aren't already attached to
one. The example translates your submission into that model in three steps:

1. **Ensure the client exists** — `POST /v1/clients`
2. **Upload this submission's documents** — `prepare` → presigned upload to storage → `finalize`
3. **Create the submission** — `POST /v1/clients/{id}/submissions`

Each step is recorded the moment it succeeds, so an interrupted run resumes where it left off
instead of creating a duplicate client or submission. This is the recommended pattern — persist
each remote ID as soon as the API returns it.

### Credentials are per organization

Magnetic issues **one API key per organization**, and a key can only ever see its own org's
data. The example stores a separate key per org and always calls with the credentials of the
org the work belongs to — there is deliberately no shared or fallback key, so one firm's returns
can never be filed under another.

Keys and webhook secrets are **sealed with AES-256-GCM and stored encrypted at rest**, never
passed through the environment. The org ID is bound in as additional authenticated data, so a
sealed credential can't be moved from one org's record to another. The master key comes from
`MAGNETIC_ENCRYPTION_KEY`; in a real deployment, source that from a KMS (the only function to
change is `masterKey()` in `magnetic-credentials.js`).

### Webhooks

Magnetic delivers status updates (`processing`, `completed`, …) to a URL you configure per org.
The example exposes one path per org — `/api/webhooks/magnetic/{slug}` — so the URL itself
identifies which org, and therefore which signing secret, a delivery belongs to. Each delivery
is verified with **HMAC-SHA256 over the raw request body** using a constant-time comparison, and
handled idempotently because delivery is at-least-once. A valid signature only proves the sender
holds *that org's* secret, so the receiver also refuses to apply an update to a submission that
belongs to a different org.

## Running it

You need Node 22 (built-ins only — no dependencies, no build step).

```bash
npm start                 # http://localhost:4000
npm run dev               # same, with --watch
```

Out of the box the app runs entirely against a local JSON store with no integration active — an
org with no Magnetic credentials simply behaves like the base app. To wire an org up to Magnetic:

1. **Set a master encryption key** so credentials can be sealed at rest:

   ```bash
   export MAGNETIC_ENCRYPTION_KEY="$(openssl rand -hex 32)"
   ```

2. **Connect an org's key** from the console (the integration panel added by `extensions.js`),
   or by POSTing the org's API key to the integration's credential endpoint. The key is sealed
   immediately; the status endpoint only ever returns a masked hint, never the secret.

3. **Point at the right environment.** The client defaults to production
   (`https://api.magnetictax.com`). An API key is issued for a specific environment; set
   `MAGNETIC_BASE_URL` to the host your key was issued for if it isn't production.

4. **Submit.** Create a client, attach documents, and submit — the submission is mirrored to
   Magnetic, and status flows back in over the webhook.

### Testing the full lifecycle with a sandbox key

A **sandbox** key lets you exercise the entire asynchronous path in seconds instead of waiting
for a real preparer. Create a submission as usual, then drive it to completion with
`POST /v1/submissions/{id}/sandbox/complete` — Magnetic fires real signed webhooks for the
transition, so your receiver, signature verification, and output-document handling all run
exactly as they would in production.

### Configuration

| Variable | Purpose | Default |
|---|---|---|
| `MAGNETIC_ENCRYPTION_KEY` | Master key that seals stored credentials (**required** to connect an org) | — |
| `MAGNETIC_BASE_URL` | API host to call | `https://api.magnetictax.com` |
| `MAGNETIC_TAX_SOFTWARE` | Default tax software for submissions | none |
| `MAGNETIC_TAX_YEAR` | Default tax year for submissions | none |
| `MAGNETIC_CREDENTIALS_FILE`, `MAGNETIC_LINKS_FILE` | Where sealed credentials and remote-link state live | alongside the app data |
| `PORT` | Web/API port | `4000` |

## Adapting it to your app

The integration is intentionally isolated so you can reuse it:

- **`apps/api/src/integrations/`** — the API client, the encrypted credential store, the
  remote-link store, and the webhook receiver. This folder is portable as-is.
- **`services/submissions.js` → `sendToMagnetic()`** — the single seam where your app hands a
  finalized submission to Magnetic. Point your own "submit" action here.
- **`apps/web/public/extensions.js`** — the console UI for connecting an org and showing remote
  status, added through the base app's extension point without editing its pages.

Wherever your app finalizes a submission, call the equivalent of `sendToMagnetic()` and store the
returned remote IDs. Everything else — credential sealing, the upload handshake, webhook
verification — carries over unchanged.

## The base "partner console" app

The host app is a minimal multi-organization submission manager: pick an org, create clients and
submissions, attach documents (PDF/Word/Excel/CSV/images up to 25 MB, validated by content, not
extension), and submit. It persists to a single local JSON file and has no dependencies, so it's
easy to run and read. Everything is scoped to an organization — clients belong to one, submissions
inherit it — which is what makes it a faithful stand-in for a real multi-tenant product.

State lives in `apps/api/data.json` and uploaded files in `apps/api/uploads/` (both gitignored);
delete them to reset. `fixtures/` has sample files for exercising the upload validation paths.

## Reference

- **API documentation:** https://integrations.magnetictax.com/
- **Authentication, uploads, submissions, sandbox, webhooks** are each covered there; this example
  implements all of them end to end.
