/**
 * Organization rules.
 *
 * An org is the tenant boundary: clients belong to one, submissions inherit it
 * through their client, and nothing is visible across orgs. Everything that
 * reads or writes tenant data takes an org and refuses to guess.
 */

import * as orgsDb from '../db/orgs.js';
import { ApiError } from './errors.js';

/**
 * Seeded on first run so the app is usable immediately and so the org selector
 * has something to select. Two rather than one on purpose: a single-org default
 * lets scoping bugs hide, because everything still works when the filter is
 * wrong.
 */
const DEFAULTS = ['Acme Accounting', 'Beacon Tax Partners'];

/** A stable, human-readable key. Used to address an org from the outside. */
export function slugify(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function listOrgs() {
  return orgsDb.list();
}

export function getOrg(id) {
  const org = orgsDb.findById(id);
  if (!org) throw new ApiError(404, `No such organization: ${id}`);
  return org;
}

export function createOrg({ name }) {
  const trimmed = name?.trim();
  if (!trimmed) throw new ApiError(400, 'Organization name is required');

  const slug = slugify(trimmed);
  if (!slug) throw new ApiError(400, 'Organization name must contain a letter or digit');
  if (orgsDb.findBySlug(slug)) {
    throw new ApiError(409, `An organization with slug '${slug}' already exists`);
  }
  return orgsDb.create({ name: trimmed, slug });
}

/** Called once at startup. Idempotent — only seeds when there are no orgs. */
export function ensureDefaults() {
  if (orgsDb.list().length) return orgsDb.list();
  return DEFAULTS.map((name) => orgsDb.create({ name, slug: slugify(name) }));
}
