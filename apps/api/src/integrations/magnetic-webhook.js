/**
 * Receiver for Magnetic's `submission.updated` webhook.
 *
 * Delivery is documented as best-effort and at-least-once, so this has to be
 * idempotent: the same status may arrive repeatedly, and out of order. We
 * treat every delivery as "here is the current state" rather than as an event
 * to apply, which makes repeats harmless by construction.
 *
 * Verification is HMAC-SHA256 over the RAW body. That matters more than it
 * looks: parsing the JSON and re-serialising it before hashing would change
 * the bytes and fail every time, and — worse — a receiver written that way
 * tends to get "fixed" by skipping verification.
 *
 * Secrets are per organization, because keys are. Magnetic offers no way to
 * tell which org a delivery belongs to except the callback URL, so each org
 * gets its own path — /api/webhooks/magnetic/{slug} — and the slug selects the
 * secret. This is what Magnetic's own docs recommend for multi-firm partners.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { credentialsFor } from './magnetic-api.js';
import * as links from './magnetic-links.js';

export const SIGNATURE_HEADER = 'x-magnetic-signature';

export function secretFor(org) {
  return credentialsFor(org)?.webhookSecret ?? null;
}

/**
 * Constant-time signature check. Returns false rather than throwing, so a
 * caller can't accidentally treat an exception as a pass.
 */
export function verify(rawBody, headerValue, key) {
  if (!key || !headerValue) return false;

  const expected = `sha256=${createHmac('sha256', key).update(rawBody).digest('hex')}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(String(headerValue));
  // timingSafeEqual throws on length mismatch, which would itself leak length.
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Apply a verified delivery. Unknown submissions are ignored rather than
 * treated as errors — the org may contain work this app didn't create, and
 * answering non-2xx would make Magnetic retry something we will never accept.
 */
export function apply(payload, orgSlug) {
  if (payload?.event !== 'submission.updated') {
    return { ignored: `unhandled event: ${payload?.event ?? '(none)'}` };
  }
  const remote = payload.submission;
  if (!remote?.id) return { ignored: 'no submission in payload' };

  const localId = links.findByRemoteSubmissionId(remote.id);
  if (!localId) return { ignored: `unknown submission ${remote.id}` };

  // A valid signature only proves the delivery came from whoever holds this
  // org's secret. It must not be allowed to move another org's submission.
  const link = links.submissionLink(localId);
  if (link?.orgSlug && link.orgSlug !== orgSlug) {
    return { ignored: `submission ${remote.id} belongs to '${link.orgSlug}', not '${orgSlug}'` };
  }

  links.saveSubmissionLink(localId, {
    status: remote.status,
    expectedCompletionAt: remote.expected_completion_at ?? null,
    outputDocuments: remote.output_documents ?? [],
    cancellationReason: remote.cancellation_reason ?? null,
    deliveredAt: payload.delivered_at ?? null,
  });
  return { applied: localId, status: remote.status };
}
