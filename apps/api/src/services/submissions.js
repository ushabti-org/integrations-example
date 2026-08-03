/**
 * Submission rules: what may be created, and when it may be submitted.
 *
 * Reads and writes go through the repositories in db/; nothing here knows how
 * records are stored or how a request arrived.
 */

import * as submissionsDb from '../db/submissions.js';
import * as clientsDb from '../db/clients.js';
import { getOrg } from './orgs.js';
import { ApiError, STATUS } from './errors.js';

// OPEN: can a submission exist without a client, or is clientId required at
// creation? We're requiring it, which may be stricter than the real API.
export function createSubmission({ clientId, reference, notes }) {
  if (!clientsDb.findById(clientId)) {
    throw new ApiError(404, `No such client: ${clientId}`);
  }
  return submissionsDb.create({
    clientId,
    reference: reference?.trim() || null,
    notes: notes?.trim() || null,
    status: STATUS.DRAFT,
  });
}

export function listSubmissions(orgId) {
  getOrg(orgId);
  // Scope through the org's clients: a submission's tenant is its client's.
  const clients = new Map(clientsDb.listByOrg(orgId).map((c) => [c.id, c]));
  return submissionsDb.listByClientIds([...clients.keys()]).map((s) => ({
    ...s,
    clientName: clients.get(s.clientId)?.name ?? '(unknown client)',
  }));
}

export function getSubmission(id) {
  const submission = submissionsDb.findById(id);
  if (!submission) throw new ApiError(404, `No such submission: ${id}`);
  const client = clientsDb.findById(submission.clientId);
  return { ...submission, clientName: client?.name ?? '(unknown client)' };
}

// ------------------------------------------------------------------ submit

// OPEN: what should submit validate beyond having a document? The current rule
// is an assumption, not a decided one.
export function submitSubmission(id) {
  const submission = submissionsDb.findById(id);
  if (!submission) throw new ApiError(404, `No such submission: ${id}`);
  if (submission.status === STATUS.SUBMITTED) {
    // OPEN: should submitting twice be idempotent rather than a conflict?
    throw new ApiError(409, 'Submission has already been submitted');
  }
  if (!submission.documents.length) {
    throw new ApiError(422, 'At least one document is required to submit');
  }
  return submissionsDb.update(id, {
    status: STATUS.SUBMITTED,
    submittedAt: new Date().toISOString(),
  });
}
