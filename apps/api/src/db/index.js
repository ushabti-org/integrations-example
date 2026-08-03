/**
 * Persistence primitive — a JSON file pretending to be a database.
 *
 * Everything above this file talks to repositories (db/clients.js,
 * db/submissions.js), never to this module directly. That indirection is the
 * whole point: when this becomes SQLite or Postgres, the repositories change
 * and the services above them don't.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const FILE = process.env.DATA_FILE
  || fileURLToPath(new URL('../../data.json', import.meta.url));

const EMPTY = { orgs: [], clients: [], submissions: [] };

function load() {
  if (!existsSync(FILE)) return structuredClone(EMPTY);
  try {
    return { ...structuredClone(EMPTY), ...JSON.parse(readFileSync(FILE, 'utf8')) };
  } catch {
    return structuredClone(EMPTY);
  }
}

const db = load();

function persist() {
  writeFileSync(FILE, JSON.stringify(db, null, 2));
}

export function all(collection) {
  return db[collection];
}

export function find(collection, id) {
  return db[collection].find((r) => r.id === id);
}

export function insert(collection, record) {
  const row = { id: randomUUID(), createdAt: new Date().toISOString(), ...record };
  db[collection].push(row);
  persist();
  return row;
}

export function update(collection, id, patch) {
  const row = find(collection, id);
  if (!row) return null;
  Object.assign(row, patch, { updatedAt: new Date().toISOString() });
  persist();
  return row;
}
