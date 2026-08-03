/** Submission repository. Storage only — no rules about what a valid state is. */

import * as store from './index.js';

const COLLECTION = 'submissions';

export function list() {
  return store.all(COLLECTION);
}

export function listByClientIds(clientIds) {
  const set = new Set(clientIds);
  return store.all(COLLECTION).filter((s) => set.has(s.clientId));
}

export function findById(id) {
  return store.find(COLLECTION, id);
}

export function create({ clientId, reference, notes, status }) {
  return store.insert(COLLECTION, {
    clientId,
    reference,
    notes,
    status,
    documents: [],
    submittedAt: null,
  });
}

export function update(id, patch) {
  return store.update(COLLECTION, id, patch);
}

export function setDocuments(id, documents) {
  return store.update(COLLECTION, id, { documents });
}
