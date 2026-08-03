/**
 * Organization repository.
 *
 * Everything else in the app hangs off an org: clients belong to one, and
 * submissions inherit it through their client. Storage only — no rules here
 * about what a valid org is or which ones should exist.
 */

import * as store from './index.js';

const COLLECTION = 'orgs';

export function list() {
  return store.all(COLLECTION);
}

export function findById(id) {
  return store.find(COLLECTION, id);
}

export function findBySlug(slug) {
  return store.all(COLLECTION).find((o) => o.slug === slug);
}

export function create({ name, slug }) {
  return store.insert(COLLECTION, { name, slug });
}
