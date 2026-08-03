/**
 * Blob storage — the bytes half of the db layer.
 *
 * Stored names are generated; the uploader's filename is metadata held in the
 * submission record and never touches a filesystem path. Callers pass a stored
 * name they got from `write()`, so a client-supplied string can't steer a read.
 */

import { writeFile, readFile, unlink, mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const UPLOADS = process.env.UPLOADS_DIR
  || fileURLToPath(new URL('../../uploads', import.meta.url));

export async function write(bytes, extension) {
  const storedAs = `${randomUUID()}${extension}`;
  await mkdir(UPLOADS, { recursive: true });
  await writeFile(join(UPLOADS, storedAs), bytes);
  return storedAs;
}

export function read(storedAs) {
  return readFile(join(UPLOADS, storedAs));
}

export function pathOf(storedAs) {
  return join(UPLOADS, storedAs);
}

export function remove(storedAs) {
  // Metadata is the source of truth; a missing file shouldn't block removal.
  return unlink(join(UPLOADS, storedAs)).catch(() => {});
}
