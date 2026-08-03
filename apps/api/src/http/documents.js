/**
 * Byte-moving endpoints. These bypass the JSON router because they stream
 * files rather than exchange objects.
 */

import { readFile } from 'node:fs/promises';
import * as documents from '../services/documents.js';
import { ApiError } from '../services/errors.js';
import { json, contentDisposition } from './respond.js';

export const UPLOAD = /^\/api\/submissions\/([\w-]+)\/documents$/;
export const DOWNLOAD =
  /^\/api\/submissions\/([\w-]+)\/documents\/([\w-]+)\/(content|download)$/;

export async function upload(req, res, submissionId) {
  // Headers are latin1, so the client percent-encodes the filename.
  const raw = req.headers['x-filename'];
  if (!raw) throw new ApiError(400, 'Missing x-filename header');
  let filename;
  try {
    filename = decodeURIComponent(raw);
  } catch {
    throw new ApiError(400, 'x-filename is not valid percent-encoding');
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > documents.MAX_UPLOAD_BYTES) {
      req.destroy();
      throw new ApiError(413, `File exceeds ${documents.MAX_UPLOAD_BYTES} bytes`);
    }
    chunks.push(chunk);
  }

  const doc = await documents.addDocument(submissionId, {
    filename,
    bytes: Buffer.concat(chunks),
  });
  json(res, 201, doc);
}

export async function download(res, submissionId, docId, disposition) {
  const { path, doc } = documents.resolveDocument(submissionId, docId);
  const bytes = await readFile(path).catch(() => {
    throw new ApiError(410, `File for '${doc.filename}' is missing from disk`);
  });
  res.writeHead(200, {
    'content-type': doc.contentType,
    'content-length': bytes.length,
    'content-disposition': contentDisposition(disposition, doc.filename),
  });
  res.end(bytes);
}
