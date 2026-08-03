# Partner console

A minimal app for managing client submissions across multiple organizations: pick an
org, create clients, create submissions, attach documents, submit.

It runs entirely against a local JSON store. There is no backend service behind it and
nothing to configure — clone it and run it.

## Running it

```bash
npm start               # http://localhost:4000
npm run dev             # same, with --watch
```

No dependencies and no build step — Node 22 built-ins only, so there is nothing to
install and nothing to audit. Set `PORT` to use a different port.

State lives in `apps/api/data.json` and uploaded files in `apps/api/uploads/`, both
gitignored. Delete them to reset.

## Layout

An npm workspace with two apps. The api serves the web app's static files, so there is
one process and one origin; if they ever need to deploy separately, that is the seam.

```
apps/web/public/            org selector plus three panes: clients, submissions, detail
apps/api/src/
  server.js                 bootstrap: create server, listen
  http/router.js            route table, dispatch, 404/405
  http/documents.js         upload and download — bytes, not JSON
  http/respond.js           json(), error mapping, static, Content-Disposition
  services/errors.js        ApiError and the submission status enum
  services/orgs.js          organizations — the tenant boundary
  services/clients.js       client rules
  services/documents.js     accepted types, size limits, content sniffing
  services/submissions.js   submission rules and state transitions
  db/index.js               persistence primitive — the only file that knows
                            records live in a JSON file
  db/orgs.js                repositories
  db/clients.js
  db/submissions.js
  db/files.js               blob storage for uploaded bytes
fixtures/                   sample files for exercising upload rejection paths
```

The layering is worth keeping as this grows:

- **services throw, http responds.** Services raise `ApiError` and never touch `res`;
  `http/respond.js` is the single place a domain error becomes a status code.
- **services talk to repositories, not to storage.** Swapping the JSON file for a real
  database means rewriting `db/` and leaving `services/` alone.
- **`server.js` does nothing but listen.** Routing lives in `http/router.js`.

Several functions carry `OPEN:` comments recording assumptions the current behaviour
rests on — whether submitting twice should be idempotent, whether lists ought to
paginate. They are open questions, not decoration.

## Organizations

Everything is scoped to an organization. Clients belong to one; submissions inherit it
through their client; nothing is visible across orgs. Two are seeded on first run
(`acme-accounting`, `beacon-tax-partners`) and more can be added from the header.

Two rather than one on purpose — with a single org, a scoping bug looks identical to
correct behaviour, because everything still shows up.

Every tenant-scoped read takes `?orgId=` explicitly and 404s without it, rather than
defaulting to "the first org" and quietly showing the wrong firm's data.

## What it does today

- Switch between organizations, and create new ones
- Create clients and submissions
- Upload real files (PDF, Word, Excel, CSV, images) up to 25 MB, via picker or drag-drop
- Per-document notes; download or preview inline
- Submit, which locks the submission against further document changes

Error handling is deliberately explicit: `422` submitting with no documents, `409` on
double-submit or editing after submit, `415` for unsupported types, and `415` again for a
file whose bytes don't match its extension (a `.txt` renamed to `.pdf` is rejected by
magic-byte sniffing, not trusted).

`fixtures/` covers all three cases without hunting for test files:
`sample-document.pdf` (valid), `mislabelled.pdf` (a text file wearing a `.pdf`
extension), and `unsupported-type.txt`.

## Known rough edges

- Persistence is a single JSON file rewritten on every change. Fine for one user on a
  laptop; not fine for anything concurrent.
- No auth. Anyone who can reach the port can drive it — so organizations are a way of
  organising data, not a security boundary. Listing is scoped, but fetching a submission
  or document by ID is not org-checked; with no identity to check against, there is
  nothing to enforce.
- No pagination anywhere in the UI.
