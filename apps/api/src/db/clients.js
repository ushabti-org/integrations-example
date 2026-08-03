/** Client repository. Knows storage; knows nothing about HTTP or validation. */

import * as store from './index.js';

const COLLECTION = 'clients';

export function listByOrg(orgId) {
  return store.all(COLLECTION).filter((c) => c.orgId === orgId);
}

export function findById(id) {
  return store.find(COLLECTION, id);
}

export function create({ orgId, name, contactEmail, industry }) {
  return store.insert(COLLECTION, { orgId, name, contactEmail, industry });
}
