import * as clientsDb from '../db/clients.js';
import { getOrg } from './orgs.js';
import { ApiError } from './errors.js';

// OPEN: does the API dedupe clients, or will repeated names create duplicates?
// OPEN: which fields are actually required? We're requiring only `name`.
export function createClient({ orgId, name, contactEmail, industry }) {
  getOrg(orgId); // 404s if the org doesn't exist, so clients can't be orphaned
  if (!name?.trim()) throw new ApiError(400, 'Client name is required');
  return clientsDb.create({
    orgId,
    name: name.trim(),
    contactEmail: contactEmail?.trim() || null,
    industry: industry?.trim() || null,
  });
}

// OPEN: pagination. Assuming a flat list until there is reason to page.
export function listClients(orgId) {
  getOrg(orgId);
  return clientsDb.listByOrg(orgId);
}

export function getClient(id) {
  const client = clientsDb.findById(id);
  if (!client) throw new ApiError(404, `No such client: ${id}`);
  return client;
}
