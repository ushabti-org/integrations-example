/** Turning values (and errors) into HTTP responses. No domain logic here. */

import { readFile } from 'node:fs/promises';
import { join, normalize, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiError } from '../services/errors.js';

/** The api serves the web app's static files — one process, one origin. */
const WEB_ROOT = process.env.WEB_ROOT
  || fileURLToPath(new URL('../../../web/public', import.meta.url));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

export function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

/** The single place domain errors become status codes. */
export function fail(res, err) {
  if (err instanceof ApiError) {
    return json(res, err.status, { error: err.message, detail: err.detail });
  }
  console.error(err);
  return json(res, 500, { error: 'Internal error' });
}

export async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw new ApiError(400, 'Request body is not valid JSON');
  }
}

/**
 * Build a Content-Disposition header that survives non-ASCII filenames.
 * HTTP headers are latin1, so "Statement of Values — 2026.pdf" throws
 * ERR_INVALID_CHAR if passed through raw. RFC 5987 wants an ASCII fallback
 * plus a percent-encoded UTF-8 form; modern browsers prefer the latter.
 */
export function contentDisposition(disposition, filename) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '');
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export async function serveStatic(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  const file = join(WEB_ROOT, rel);
  if (!file.startsWith(WEB_ROOT)) return json(res, 403, { error: 'Forbidden' });
  try {
    const content = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(content);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  }
}
