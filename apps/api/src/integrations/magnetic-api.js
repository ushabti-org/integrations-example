/**
 * HTTP client for the Magnetic Integrations API.
 *
 * https://integrations.magnetictax.com/ · base https://api.magnetictax.com
 *
 * This file speaks Magnetic's vocabulary only — `friendly_name`, `tax_software`,
 * `document_ids`. Translating our domain into it happens one layer up, in
 * services/submissions.js. Nothing here knows what a "draft" is.
 *
 * Credentials are PER ORGANIZATION. Magnetic issues one key per org, and a key
 * can only ever see its own org's data, so a single global key would silently
 * file one firm's returns under another. Every call therefore carries the
 * credentials of the org it belongs to; there is deliberately no fallback.
 *
 * Keys and webhook secrets are NOT read from the environment. They live
 * encrypted at rest — see magnetic-credentials.js — and are decrypted on use.
 * Host and tax year may still fall back to MAGNETIC_BASE_URL /
 * MAGNETIC_TAX_YEAR, since neither is a secret or identifies a tenant.
 *
 * The base URL defaults to production (api.magnetictax.com) and is configurable
 * via MAGNETIC_BASE_URL. A key is issued for a specific environment, so point
 * MAGNETIC_BASE_URL at the host your key came from.
 */

import * as vault from './magnetic-credentials.js';

const DEFAULT_BASE = 'https://api.magnetictax.com';
const TIMEOUT_MS = 30_000;

/**
 * Resolve one org's credentials from the encrypted store. Returns null when the
 * org has no record, or when it cannot be decrypted — which is how the
 * integration stays inert for orgs that aren't wired up.
 */
export function credentialsFor(org) {
  const secrets = vault.reveal(org.id);
  if (!secrets?.apiKey) return null;
  return {
    slug: org.slug,
    apiKey: secrets.apiKey,
    webhookSecret: secrets.webhookSecret,
    baseUrl: secrets.baseUrl || process.env.MAGNETIC_BASE_URL || DEFAULT_BASE,
    taxSoftware: secrets.taxSoftware || process.env.MAGNETIC_TAX_SOFTWARE || null,
    taxYear: secrets.taxYear || Number(process.env.MAGNETIC_TAX_YEAR) || null,
  };
}

export function isConfiguredFor(org) {
  return credentialsFor(org) !== null;
}

/** Tax software targets accepted by POST /v1/clients/{id}/submissions. */
export const TAX_SOFTWARE = [
  'Drake', 'Lacerte', 'ProConnect', 'ProSeries', 'Axcess', 'UltraTax',
];

/** Earliest tax year the API documents as accepted. */
export const MIN_TAX_YEAR = 2025;

export class MagneticError extends Error {
  constructor(status, message, body) {
    super(message);
    this.name = 'MagneticError';
    this.status = status;
    this.body = body;
  }
}

const orgCache = new Map();

/** Organization info, fetched once per org. Cheap, and it changes rarely. */
export async function organization(creds) {
  if (!orgCache.has(creds.slug)) {
    orgCache.set(creds.slug, await request(creds, 'GET', '/v1/organization'));
  }
  return orgCache.get(creds.slug);
}

/**
 * Magnetic requires tax_software and tax_year on every submission and our
 * model carries neither.
 *
 * tax_software is published per-org as `default_tax_software`, so we ask the
 * API rather than making the operator restate it — an env var that disagreed
 * with the org would send a preparer the wrong package, which is exactly the
 * mistake this avoids. MAGNETIC_TAX_SOFTWARE still overrides when a firm
 * genuinely files with more than one.
 *
 * tax_year has no equivalent, so it stays configuration.
 */
export async function submissionDefaults(creds) {
  const remote = await organization(creds).catch(() => ({}));
  return {
    taxSoftware: creds.taxSoftware || remote.default_tax_software || null,
    taxYear: creds.taxYear,
  };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Docs don't publish rate limits ("subject to change"), so we honour whatever
 * the 429 tells us — Retry-After header or retry_after_seconds body field —
 * and back off on 5xx. Anything else fails fast; retrying a 4xx won't help.
 */
async function request(creds, method, path, body, attempt = 1) {
  if (!creds?.apiKey) {
    throw new MagneticError(0, `No API key configured for organization '${creds?.slug}'`);
  }

  let res;
  try {
    res = await fetch(`${creds.baseUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${creds.apiKey}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    // A timeout on a write is NOT safe to blind-retry — the docs are explicit
    // that the call may have landed. Surface it and let the caller reconcile.
    throw new MagneticError(0, `${method} ${path} failed: ${err.message}`);
  }

  const text = await res.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { message: text.slice(0, 500) };
  }

  if (res.ok) return payload;

  if ((res.status === 429 || res.status >= 500) && attempt <= 3) {
    const headerWait = Number(res.headers.get('retry-after'));
    const bodyWait = Number(payload.retry_after_seconds);
    const waitSec = headerWait || bodyWait || 2 ** attempt;
    await sleep(Math.min(waitSec, 60) * 1000);
    return request(creds, method, path, body, attempt + 1);
  }

  throw new MagneticError(
    res.status,
    payload.message || `${method} ${path} → ${res.status}`,
    payload,
  );
}

// ------------------------------------------------------------------- org

/** Confirms the key works and reports whether it is a sandbox key. */
export function getOrganization(creds) {
  return request(creds, 'GET', '/v1/organization');
}

// ---------------------------------------------------------------- clients

export function createClient(creds, { friendlyName, taxpayerTin }) {
  return request(creds, 'POST', '/v1/clients', {
    friendly_name: friendlyName,
    // Only sent when present — we deliberately never store this locally.
    ...(taxpayerTin ? { taxpayer_tin: taxpayerTin } : {}),
  });
}

export async function listClients(creds) {
  // Responses are enveloped as {clients: [...]} — the docs' examples imply a
  // bare array. Still no pagination fields of any kind.
  const { clients = [] } = await request(creds, 'GET', '/v1/clients');
  return clients;
}

// -------------------------------------------------------------- documents

/**
 * Step 1 of 3: ask for presigned upload targets.
 *
 * Returns {upload_targets: [{document_id, filename, upload_url, fields}], …}.
 * Verified against dev: the policy allows 1 byte to 1 GB and expires 7 days
 * out, so prepare-now-upload-later is safe. The docs state neither.
 */
export function prepareDocuments(creds, clientId, documents) {
  return request(creds, 'POST', `/v1/clients/${clientId}/documents/prepare`, {
    documents: documents.map((d) => ({
      filename: d.filename,
      content_type: d.contentType,
    })),
  });
}

/**
 * Step 2 of 3: POST the bytes straight to storage.
 *
 * The presigned form requires every field from `prepare` first and the `file`
 * part LAST — FormData preserves insertion order, so the order below matters.
 * Success is 204 with an empty body.
 */
export async function uploadToTarget(target, { filename, contentType, bytes }) {
  const form = new FormData();
  for (const [k, v] of Object.entries(target.fields || {})) form.append(k, v);
  form.append('file', new File([bytes], filename, { type: contentType }));

  const res = await fetch(target.upload_url, {
    method: 'POST',
    body: form, // let fetch set the multipart boundary
    signal: AbortSignal.timeout(TIMEOUT_MS * 4), // files can be large
  });

  if (res.status !== 204 && !res.ok) {
    throw new MagneticError(
      res.status,
      `Upload of '${filename}' rejected by storage (${res.status})`,
      (await res.text()).slice(0, 500),
    );
  }
  return target.document_id;
}

/** Step 3 of 3: confirm the uploads landed and make them submittable. */
export function finalizeDocuments(creds, clientId, documentIds) {
  return request(creds, 'POST', `/v1/clients/${clientId}/documents/finalize`, {
    document_ids: documentIds,
  });
}

// ------------------------------------------------------------ submissions

export function createSubmission(creds, clientId, { taxSoftware, taxYear, proconnect }) {
  return request(creds, 'POST', `/v1/clients/${clientId}/submissions`, {
    tax_software: taxSoftware,
    tax_year: taxYear,
    ...(proconnect
      ? {
          proconnect_client_id: proconnect.clientId,
          proconnect_engagement_id: proconnect.engagementId,
        }
      : {}),
  });
}

export function getSubmission(creds, submissionId) {
  return request(creds, 'GET', `/v1/submissions/${submissionId}`);
}

export async function listSubmissions(creds, { clientId, status } = {}) {
  const q = new URLSearchParams();
  if (clientId) q.set('client_id', clientId);
  if (status) q.set('status', status);
  const qs = q.toString();
  // Enveloped as {submissions: [...]}, same as /v1/clients.
  const { submissions = [] } = await request(creds, 'GET', `/v1/submissions${qs ? `?${qs}` : ''}`);
  return submissions;
}

// ------------------------------------------------------------ sandbox only

/** Drives a sandbox submission to a terminal state; fires a real webhook. */
export function sandboxComplete(creds, submissionId) {
  return request(creds, 'POST', `/v1/submissions/${submissionId}/sandbox/complete`);
}

export function sandboxCancel(creds, submissionId, reason) {
  return request(creds, 'POST', `/v1/submissions/${submissionId}/sandbox/cancel`,
    reason ? { cancellation_reason: reason } : undefined);
}
