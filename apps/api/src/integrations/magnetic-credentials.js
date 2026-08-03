/**
 * Per-organization Magnetic credentials, encrypted at rest.
 *
 * Keys and webhook secrets are stored here rather than passed through the
 * environment. Each org's secrets are sealed individually with AES-256-GCM
 * under one master key, so the stored file is useless on its own.
 *
 * The org ID is bound in as additional authenticated data. A sealed blob
 * therefore cannot be moved from one org's record to another's — the tag stops
 * verifying — which matters here because using the wrong org's key would file
 * one firm's returns under another and the API would not object.
 *
 *   MAGNETIC_ENCRYPTION_KEY   32 bytes, hex or base64. The only secret that
 *                             still lives in the environment.
 *
 * WHAT THIS PROTECTS: a copy of the data file — a backup, a stray commit, a
 * laptop. WHAT IT DOES NOT: a compromised process, which holds the master key
 * and can decrypt everything. For that, the master key belongs in a KMS or
 * secret manager rather than an environment variable, and this module is shaped
 * so that swapping `masterKey()` for a KMS call is the only change needed.
 */

import { readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const FILE = process.env.MAGNETIC_CREDENTIALS_FILE
  || fileURLToPath(new URL('../../magnetic-credentials.json', import.meta.url));

const ALGORITHM = 'aes-256-gcm';

/** Parse the master key. Returns null when unset, so callers can fail closed. */
export function masterKey() {
  const raw = process.env.MAGNETIC_ENCRYPTION_KEY;
  if (!raw) return null;
  const buf = /^[0-9a-f]{64}$/i.test(raw)
    ? Buffer.from(raw, 'hex')
    : Buffer.from(raw, 'base64');
  if (buf.length !== 32) return null;
  return buf;
}

export function hasMasterKey() {
  return masterKey() !== null;
}

/** Identifies which master key sealed a record, without revealing it. */
function keyFingerprint(key) {
  return createHash('sha256').update(key).digest('hex').slice(0, 12);
}

function seal(plaintext, orgId, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(Buffer.from(orgId, 'utf8')); // binds the blob to this org
  const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  return {
    iv: iv.toString('base64'),
    ct: ct.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
  };
}

function open(sealed, orgId, key) {
  if (!sealed) return null;
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(sealed.iv, 'base64'));
  decipher.setAAD(Buffer.from(orgId, 'utf8'));
  decipher.setAuthTag(Buffer.from(sealed.tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(sealed.ct, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

// ------------------------------------------------------------------ storage

function load() {
  if (!existsSync(FILE)) return {};
  try {
    return JSON.parse(readFileSync(FILE, 'utf8'));
  } catch {
    return {};
  }
}

const records = load();

function persist() {
  writeFileSync(FILE, JSON.stringify(records, null, 2));
  // Best effort: keep the sealed file off other local accounts.
  try {
    chmodSync(FILE, 0o600);
  } catch {
    /* not fatal — the contents are sealed regardless */
  }
}

// -------------------------------------------------------------------- api

/** A hint safe to show in a UI or log: enough to recognise, not to use. */
function hint(apiKey) {
  return apiKey.length > 10 ? `${apiKey.slice(0, 8)}…${apiKey.slice(-4)}` : '…';
}

export function store(orgId, { apiKey, webhookSecret, baseUrl, taxSoftware, taxYear }) {
  const key = masterKey();
  if (!key) throw new Error('MAGNETIC_ENCRYPTION_KEY is not set or is not 32 bytes');
  if (!apiKey) throw new Error('apiKey is required');

  records[orgId] = {
    apiKey: seal(apiKey, orgId, key),
    webhookSecret: webhookSecret ? seal(webhookSecret, orgId, key) : null,
    // Not secrets, so left readable — they are operational config, and having
    // them in the clear makes misconfiguration diagnosable.
    baseUrl: baseUrl || null,
    taxSoftware: taxSoftware || null,
    taxYear: Number(taxYear) || null,
    apiKeyHint: hint(apiKey),
    sealedWith: keyFingerprint(key),
    updatedAt: new Date().toISOString(),
  };
  persist();
  return describe(orgId);
}

export function remove(orgId) {
  const existed = Boolean(records[orgId]);
  delete records[orgId];
  persist();
  return { removed: existed };
}

/** Non-secret summary. Never decrypts, so it is safe when the key is absent. */
export function describe(orgId) {
  const rec = records[orgId];
  if (!rec) return { configured: false };
  return {
    configured: true,
    apiKeyHint: rec.apiKeyHint,
    hasWebhookSecret: Boolean(rec.webhookSecret),
    baseUrl: rec.baseUrl,
    taxSoftware: rec.taxSoftware,
    taxYear: rec.taxYear,
    updatedAt: rec.updatedAt,
    // True when the record was sealed under a different master key than the
    // one currently configured — i.e. it can no longer be opened.
    unreadable: hasMasterKey() && rec.sealedWith !== keyFingerprint(masterKey()),
  };
}

/** Decrypt one org's credentials. Returns null when absent or unreadable. */
export function reveal(orgId) {
  const rec = records[orgId];
  const key = masterKey();
  if (!rec || !key) return null;
  try {
    return {
      apiKey: open(rec.apiKey, orgId, key),
      webhookSecret: open(rec.webhookSecret, orgId, key),
      baseUrl: rec.baseUrl,
      taxSoftware: rec.taxSoftware,
      taxYear: rec.taxYear,
    };
  } catch {
    // Wrong master key, tampered file, or a blob moved between orgs.
    return null;
  }
}

/** Convenience for operators: `node -e "...generateMasterKey()"`. */
export function generateMasterKey() {
  return randomBytes(32).toString('base64');
}
