/**
 * Document rules: what we accept, and what a document is allowed to become.
 *
 * Bytes go to db/files.js; metadata rides on the submission record. This layer
 * owns the validation, which is deliberately stricter than trusting a filename.
 */

import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import * as submissionsDb from '../db/submissions.js';
import * as files from '../db/files.js';
import { ApiError, STATUS } from './errors.js';

/** Per-file ceiling. A guess — the real API's limit is unknown. */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** Extension → content type. Submissions carry more than PDFs in practice. */
const ACCEPTED = new Map([
  ['.pdf', 'application/pdf'],
  ['.doc', 'application/msword'],
  ['.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['.xls', 'application/vnd.ms-excel'],
  ['.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['.csv', 'text/csv'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
]);

export const ACCEPTED_EXTENSIONS = [...ACCEPTED.keys()];

function draftOrThrow(id) {
  const submission = submissionsDb.findById(id);
  if (!submission) throw new ApiError(404, `No such submission: ${id}`);
  if (submission.status !== STATUS.DRAFT) {
    // Assumed rule. If the API actually allows edits after submit, relax this.
    throw new ApiError(409, 'Cannot change documents on a submitted submission');
  }
  return submission;
}

export async function addDocument(id, { filename, bytes }) {
  const submission = draftOrThrow(id);

  const name = (filename || '').trim();
  if (!name) throw new ApiError(400, 'Filename is required');

  const ext = extname(name).toLowerCase();
  if (!ACCEPTED.has(ext)) {
    throw new ApiError(415, `Unsupported file type '${ext || '(none)'}'`, {
      accepted: ACCEPTED_EXTENSIONS,
    });
  }
  if (!bytes?.length) throw new ApiError(400, 'File is empty');
  if (bytes.length > MAX_UPLOAD_BYTES) {
    throw new ApiError(413, `File exceeds ${MAX_UPLOAD_BYTES} bytes`);
  }
  // Trust the bytes over the extension — a renamed file is still not a PDF.
  if (ext === '.pdf' && bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new ApiError(415, `'${name}' is named .pdf but isn't a PDF`);
  }

  const storedAs = await files.write(bytes, ext);
  const doc = {
    id: randomUUID(),
    filename: name,
    contentType: ACCEPTED.get(ext),
    size: bytes.length,
    storedAs,
    note: null,
    uploadedAt: new Date().toISOString(),
  };
  submissionsDb.setDocuments(id, [...submission.documents, doc]);
  return doc;
}

export async function removeDocument(id, docId) {
  const submission = draftOrThrow(id);
  const doc = submission.documents.find((d) => d.id === docId);
  if (!doc) throw new ApiError(404, `No such document: ${docId}`);

  await files.remove(doc.storedAs);
  submissionsDb.setDocuments(id, submission.documents.filter((d) => d.id !== docId));
  return { removed: docId };
}

export function annotateDocument(id, docId, note) {
  const submission = draftOrThrow(id);
  const doc = submission.documents.find((d) => d.id === docId);
  if (!doc) throw new ApiError(404, `No such document: ${docId}`);
  doc.note = note?.trim() || null;
  submissionsDb.setDocuments(id, submission.documents);
  return doc;
}

/** Resolve a document to bytes on disk. Lookup is by ID, never by client path. */
export function resolveDocument(id, docId) {
  const submission = submissionsDb.findById(id);
  if (!submission) throw new ApiError(404, `No such submission: ${id}`);
  const doc = submission.documents.find((d) => d.id === docId);
  if (!doc) throw new ApiError(404, `No such document: ${docId}`);
  return { path: files.pathOf(doc.storedAs), doc };
}
