/**
 * Submission rules: what may be created, and when it may be submitted.
 *
 * Reads and writes go through the repositories in db/; nothing here knows how
 * records are stored or how a request arrived.
 */

import * as submissionsDb from '../db/submissions.js';
import * as clientsDb from '../db/clients.js';
import * as files from '../db/files.js';
import * as magnetic from '../integrations/magnetic-api.js';
import * as links from '../integrations/magnetic-links.js';
import * as vault from '../integrations/magnetic-credentials.js';
import { getOrg } from './orgs.js';
import { ApiError, STATUS } from './errors.js';

// OPEN: can a submission exist without a client, or is clientId required at
// creation? We're requiring it, which may be stricter than necessary.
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

/**
 * What the UI needs to know about an org's Magnetic wiring, and about one
 * submission's remote state. Read-only, and safe to call for orgs that have no
 * key — it simply reports that they don't.
 */
export function magneticStatus(orgId) {
  const org = getOrg(orgId);
  return { ...vault.describe(org.id), orgSlug: org.slug, sealed: vault.hasMasterKey() };
}

/**
 * Store one org's credentials. Write-only by design: nothing reads them back
 * out over HTTP, so a mistake here is recoverable only by overwriting.
 */
export function setMagneticCredentials(orgId, body) {
  const org = getOrg(orgId);
  if (!vault.hasMasterKey()) {
    throw new ApiError(503,
      'MAGNETIC_ENCRYPTION_KEY is not set, so credentials cannot be sealed');
  }
  if (!body?.apiKey?.startsWith('mag_')) {
    throw new ApiError(400, 'apiKey must be a mag_… key');
  }
  if (body.webhookSecret && !body.webhookSecret.startsWith('whsec_')) {
    throw new ApiError(400, 'webhookSecret must be a whsec_… value');
  }
  try {
    return { ...vault.store(org.id, body), orgSlug: org.slug };
  } catch (err) {
    throw new ApiError(500, err.message);
  }
}

export function removeMagneticCredentials(orgId) {
  const org = getOrg(orgId);
  return vault.remove(org.id);
}

export function magneticLink(id) {
  const submission = submissionsDb.findById(id);
  if (!submission) throw new ApiError(404, `No such submission: ${id}`);
  const client = clientsDb.findById(submission.clientId);
  const org = getOrg(client.orgId);
  return {
    configured: magnetic.isConfiguredFor(org),
    orgSlug: org.slug,
    link: links.submissionLink(id) ?? null,
  };
}

// ------------------------------------------------------------------ submit

// OPEN: what should submit validate beyond having a document? The current rule
// is an assumption, not a decided one.
export async function submitSubmission(id) {
  const submission = submissionsDb.findById(id);
  if (!submission) throw new ApiError(404, `No such submission: ${id}`);
  if (submission.status === STATUS.SUBMITTED) {
    // OPEN: should submitting twice be idempotent rather than a conflict?
    throw new ApiError(409, 'Submission has already been submitted');
  }
  if (!submission.documents.length) {
    throw new ApiError(422, 'At least one document is required to submit');
  }

  // Credentials are per organization, so resolve them from the submission's
  // own client. An org with no key is simply inert — submitting does exactly
  // what it did before the integration existed.
  const client = clientsDb.findById(submission.clientId);
  if (!client) throw new ApiError(404, `No such client: ${submission.clientId}`);
  const org = getOrg(client.orgId);

  const creds = magnetic.credentialsFor(org);
  if (creds) await sendToMagnetic(submission, client, creds);

  return submissionsDb.update(id, {
    status: STATUS.SUBMITTED,
    submittedAt: new Date().toISOString(),
  });
}

/**
 * Translate one of our submissions into Magnetic's model and send it.
 *
 * Their model isn't ours: documents are uploaded against the *client*, not the
 * submission, and creating a submission takes whichever of that client's
 * finalized documents are not already attached to one. The mapping happens
 * here and nowhere else — none of it reaches the base records, which is why
 * the remote IDs live in magnetic-links.js.
 *
 *   1. ensure the client exists there    POST /v1/clients
 *   2. push this submission's documents  prepare -> upload -> finalize
 *   3. create the submission             POST /v1/clients/{id}/submissions
 *
 * Each step is recorded the moment it succeeds. The API has no idempotency
 * keys and its docs warn a timed-out create may still have landed, so a retry
 * has to see how far it got and resume rather than start over.
 *
 * Document lifetime, verified against dev: a submission consumes the client's
 * unattached finalized documents. Afterwards the client has none, and the next
 * submission requires fresh uploads — it is then flagged `is_resubmission`
 * with `resubmission_of` pointing at the parent. So documents do NOT leak
 * between submissions, and mapping one of our clients to one of theirs is
 * safe as well as being their intended usage.
 */
async function sendToMagnetic(submission, client, creds) {
  const { taxSoftware, taxYear } = await magnetic.submissionDefaults(creds);

  // Magnetic requires both and our model carries neither. tax_software comes
  // from the organization's own default; tax_year is configuration. Neither
  // is something the UI has to ask for.
  if (!magnetic.TAX_SOFTWARE.includes(taxSoftware)) {
    throw new ApiError(500, taxSoftware
      ? `tax software '${taxSoftware}' is not one of: ${magnetic.TAX_SOFTWARE.join(', ')}`
      : `No tax software for '${creds.slug}': the Magnetic organization has no `
        + 'default_tax_software and no override is set');
  }
  if (!Number.isInteger(taxYear) || taxYear < magnetic.MIN_TAX_YEAR) {
    throw new ApiError(500,
      `Tax year for '${creds.slug}' must be ${magnetic.MIN_TAX_YEAR} or later`);
  }

  try {
    const remoteClientId = await ensureRemoteClient(client, creds);
    await pushDocuments(remoteClientId, submission, creds);
    const remote = await magnetic.createSubmission(creds, remoteClientId, { taxSoftware, taxYear });

    return links.saveSubmissionLink(submission.id, {
      orgSlug: creds.slug,
      remoteClientId,
      remoteSubmissionId: remote.id,
      status: remote.status,
      taxSoftware,
      taxYear,
      expectedCompletionAt: remote.expected_completion_at ?? null,
      isResubmission: remote.is_resubmission ?? false,
      outputDocuments: remote.output_documents ?? [],
    });
  } catch (err) {
    throw asApiError(err);
  }
}

/** Map one of our clients to one of theirs, creating it on first use. */
async function ensureRemoteClient(client, creds) {
  const existing = links.clientRemoteId(client.id);
  if (existing) return existing;

  const remote = await magnetic.createClient(creds, {
    friendlyName: client.name,
    // We hold no TIN, deliberately. If one is ever added it should pass through
    // and never reach local disk.
    taxpayerTin: null,
  });
  // Record the remote id the moment it comes back, so an interrupted run resumes
  // instead of creating a duplicate client on the next attempt.
  return links.linkClient(client.id, remote.id);
}

/** prepare -> upload -> finalize, skipping anything already pushed. */
async function pushDocuments(remoteClientId, submission, creds) {
  const pending = submission.documents.filter(
    (d) => !links.documentRemoteId(submission.id, d.id));
  if (!pending.length) return;

  const { upload_targets: targets = [] } =
    await magnetic.prepareDocuments(creds, remoteClientId, pending.map((d) => ({
      filename: d.filename,
      contentType: d.contentType,
    })));

  if (targets.length !== pending.length) {
    throw new ApiError(502,
      `Magnetic returned ${targets.length} upload targets for ${pending.length} documents`);
  }

  const uploaded = [];
  for (const [i, doc] of pending.entries()) {
    const bytes = await files.read(doc.storedAs);
    await magnetic.uploadToTarget(targets[i], {
      filename: doc.filename,
      contentType: doc.contentType,
      bytes,
    });
    links.linkDocument(submission.id, doc.id, targets[i].document_id);
    uploaded.push(targets[i].document_id);
  }

  const result = await magnetic.finalizeDocuments(creds, remoteClientId, uploaded);

  // NOTE: we send document_ids but failures come back as *indices* into that
  // array. Mapping back by position is the only option the API leaves us.
  const failedIdx = result?.failed_document_indices ?? [];
  if (failedIdx.length) {
    const names = failedIdx.map((i) => pending[i]?.filename ?? `#${i}`);
    throw new ApiError(502, `Magnetic could not finalize: ${names.join(', ')}`);
  }
}

/** Refresh what Magnetic says about a submission we sent. */
export async function syncSubmission(id) {
  const submission = submissionsDb.findById(id);
  if (!submission) throw new ApiError(404, `No such submission: ${id}`);
  const link = links.submissionLink(id);
  if (!link?.remoteSubmissionId) {
    throw new ApiError(409, 'Submission was never sent to Magnetic');
  }

  // Read back with the same org's credentials that created it.
  const client = clientsDb.findById(submission.clientId);
  const creds = magnetic.credentialsFor(getOrg(client.orgId));
  if (!creds) throw new ApiError(409, 'This organization has no Magnetic credentials');

  try {
    const remote = await magnetic.getSubmission(creds, link.remoteSubmissionId);
    return links.saveSubmissionLink(id, {
      status: remote.status,
      expectedCompletionAt: remote.expected_completion_at ?? null,
      outputDocuments: remote.output_documents ?? [],
      cancellationReason: remote.cancellation_reason ?? null,
    });
  } catch (err) {
    throw asApiError(err);
  }
}

/** Surface their message verbatim — a translated error is a lost finding. */
function asApiError(err) {
  if (err instanceof magnetic.MagneticError) {
    return new ApiError(err.status || 502, `Magnetic: ${err.message}`, err.body);
  }
  return err;
}
