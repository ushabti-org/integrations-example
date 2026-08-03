/**
 * Route table and dispatch.
 *
 * Handlers here do nothing but call a service and hand back a value — every
 * status code, body parse, and error translation lives in this file or in
 * respond.js, never in services/.
 */

import * as orgs from '../services/orgs.js';
import * as clients from '../services/clients.js';
import * as submissions from '../services/submissions.js';
import * as documents from '../services/documents.js';
import { json, fail, readJsonBody, serveStatic } from './respond.js';
import * as bytes from './documents.js';
import * as webhook from './webhook.js';

const routes = [
  ['GET', /^\/api\/orgs$/, () => orgs.listOrgs()],
  ['POST', /^\/api\/orgs$/, (_m, body) => orgs.createOrg(body)],

  // Tenant-scoped reads take the org explicitly rather than defaulting to one,
  // so a missing org is an error instead of silently showing someone else's data.
  ['GET', /^\/api\/clients$/, (_m, _b, q) => clients.listClients(q.get('orgId'))],
  ['POST', /^\/api\/clients$/, (_m, body) => clients.createClient(body)],

  ['GET', /^\/api\/submissions$/, (_m, _b, q) => submissions.listSubmissions(q.get('orgId'))],
  ['POST', /^\/api\/submissions$/, (_m, body) => submissions.createSubmission(body)],
  ['GET', /^\/api\/submissions\/([\w-]+)$/, (m) => submissions.getSubmission(m[1])],
  ['POST', /^\/api\/submissions\/([\w-]+)\/submit$/, (m) =>
    submissions.submitSubmission(m[1])],
  ['POST', /^\/api\/submissions\/([\w-]+)\/sync$/, (m) =>
    submissions.syncSubmission(m[1])],
  ['GET', /^\/api\/integrations\/magnetic$/, (_m, _b, q) =>
    submissions.magneticStatus(q.get('orgId'))],
  ['PUT', /^\/api\/integrations\/magnetic\/credentials$/, (_m, body) =>
    submissions.setMagneticCredentials(body.orgId, body)],
  ['DELETE', /^\/api\/integrations\/magnetic\/credentials$/, (_m, body) =>
    submissions.removeMagneticCredentials(body.orgId)],
  ['GET', /^\/api\/submissions\/([\w-]+)\/magnetic$/, (m) =>
    submissions.magneticLink(m[1])],

  ['DELETE', /^\/api\/submissions\/([\w-]+)\/documents\/([\w-]+)$/, (m) =>
    documents.removeDocument(m[1], m[2])],
  ['PATCH', /^\/api\/submissions\/([\w-]+)\/documents\/([\w-]+)$/, (m, body) =>
    documents.annotateDocument(m[1], m[2], body.note)],
];

export async function handle(req, res) {
  const { pathname, searchParams } = new URL(req.url, `http://${req.headers.host}`);

  if (!pathname.startsWith('/api/')) return serveStatic(res, pathname);

  try {
    // Signature is over the raw body, so this must not go through the JSON
    // router — see integrations/magnetic-webhook.js.
    const hook = pathname.match(webhook.PATH);
    if (hook && req.method === 'POST') {
      return await webhook.receive(req, res, hook[1]);
    }

    const up = pathname.match(bytes.UPLOAD);
    if (up && req.method === 'POST') return await bytes.upload(req, res, up[1]);

    const down = pathname.match(bytes.DOWNLOAD);
    if (down && req.method === 'GET') {
      return await bytes.download(res, down[1], down[2],
        down[3] === 'download' ? 'attachment' : 'inline');
    }
  } catch (err) {
    return fail(res, err);
  }

  // Track path-matched-but-wrong-method separately, so a later route with the
  // right method still gets a chance before we answer 405.
  let pathMatched = false;

  for (const [method, pattern, handler] of routes) {
    const match = pathname.match(pattern);
    if (!match) continue;
    if (req.method !== method) {
      pathMatched = true;
      continue;
    }
    try {
      const body = method === 'GET' ? {} : await readJsonBody(req);
      return json(res, method === 'POST' ? 201 : 200,
        await handler(match, body, searchParams));
    } catch (err) {
      return fail(res, err);
    }
  }

  if (pathMatched) {
    return json(res, 405, { error: `Method not allowed: ${req.method} ${pathname}` });
  }
  json(res, 404, { error: `No route for ${req.method} ${pathname}` });
}
