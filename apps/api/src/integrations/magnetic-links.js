/**
 * Where integration state lives — deliberately not on the base records.
 *
 * Magnetic assigns its own integer IDs to clients and submissions, and a
 * submission carries remote status for days after we create it. All of that is
 * integration bookkeeping, so it goes in its own file rather than growing new
 * columns on `clients` and `submissions`. Remove the integration and the base
 * data is exactly as it was.
 *
 * Same primitive as db/: a JSON file, rewritten on change.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FILE = process.env.MAGNETIC_LINKS_FILE
  || fileURLToPath(new URL('../../magnetic-links.json', import.meta.url));

const EMPTY = { clients: {}, submissions: {} };

function load() {
  if (!existsSync(FILE)) return structuredClone(EMPTY);
  try {
    return { ...structuredClone(EMPTY), ...JSON.parse(readFileSync(FILE, 'utf8')) };
  } catch {
    return structuredClone(EMPTY);
  }
}

const links = load();

function persist() {
  writeFileSync(FILE, JSON.stringify(links, null, 2));
}

/** Remote client ID for one of ours, or undefined. */
export function clientRemoteId(localId) {
  return links.clients[localId];
}

export function linkClient(localId, remoteId) {
  links.clients[localId] = remoteId;
  persist();
  return remoteId;
}

/** Everything we know about a submission over there. */
export function submissionLink(localId) {
  return links.submissions[localId];
}

export function saveSubmissionLink(localId, patch) {
  links.submissions[localId] = {
    ...links.submissions[localId],
    ...patch,
    syncedAt: new Date().toISOString(),
  };
  persist();
  return links.submissions[localId];
}

/** Our submission ID for one of theirs — the webhook only knows their ID. */
export function findByRemoteSubmissionId(remoteId) {
  const hit = Object.entries(links.submissions)
    .find(([, v]) => v?.remoteSubmissionId === remoteId);
  return hit?.[0];
}

/** Remote document IDs already uploaded, keyed by our document ID. */
export function documentRemoteId(localSubmissionId, localDocId) {
  return links.submissions[localSubmissionId]?.documents?.[localDocId];
}

export function linkDocument(localSubmissionId, localDocId, remoteDocId) {
  const entry = links.submissions[localSubmissionId] ?? {};
  entry.documents = { ...entry.documents, [localDocId]: remoteDocId };
  links.submissions[localSubmissionId] = entry;
  persist();
  return remoteDocId;
}
