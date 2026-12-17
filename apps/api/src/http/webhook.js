/**
 * HTTP edge for the Magnetic webhook. Reads the raw body, verifies, applies.
 *
 * Responds 2xx quickly for anything we accept — including deliveries we
 * deliberately ignore — because a non-2xx makes Magnetic retry with backoff,
 * and retrying something we will never accept is just noise for both sides.
 */

import * as hook from '../integrations/magnetic-webhook.js';
import * as orgs from '../services/orgs.js';
import { json } from './respond.js';

/** One path per org — the slug tells us which secret to verify with. */
export const PATH = /^\/api\/webhooks\/magnetic\/([a-z0-9-]+)$/;

const MAX_BYTES = 1024 * 1024;

export async function receive(req, res, slug) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BYTES) {
      req.destroy();
      return json(res, 413, { error: 'Webhook body too large' });
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks);

  const org = orgs.listOrgs().find((o) => o.slug === slug);
  if (!org) return json(res, 404, { error: `No such organization: ${slug}` });

  const secret = hook.secretFor(org);
  if (!secret) {
    // Refuse rather than accept unverified deliveries.
    return json(res, 503, { error: `No webhook secret configured for '${slug}'` });
  }
  if (!hook.verify(raw, req.headers[hook.SIGNATURE_HEADER], secret)) {
    return json(res, 401, { error: 'Bad signature' });
  }

  let payload;
  try {
    payload = JSON.parse(raw.toString());
  } catch {
    return json(res, 400, { error: 'Body is not valid JSON' });
  }

  return json(res, 200, hook.apply(payload, slug));
}
