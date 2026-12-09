import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Profiles live in a per-user vault, encrypted with a key derived from the Telnyx
// API key the user signs in with. The file name is an HMAC of that key, so
// neither the vault's owner nor its contents can be read from disk alone.

export const SELF_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const DATA_DIR = path.resolve(process.env.EDGE_CP_DATA_DIR || path.join(SELF_DIR, 'data'));
const VAULT_DIR = path.join(DATA_DIR, 'vaults');
const IDLE_MS = Math.min(Math.max(Number(process.env.SESSION_IDLE_HOURS) || 8, 0.05), 24) * 3600_000;
const MAX_MS = 24 * 3600_000;
export const COLORS = ['#2f6fed', '#00c08b', '#7c5cff', '#e5484d', '#f59e0b', '#0ea5e9', '#d946ef', '#64748b'];

// Owner-only permissions on POSIX. Windows ignores the mode bits; there the data
// folder sits in the user's own profile (%LOCALAPPDATA%), which other users cannot read.
fs.mkdirSync(VAULT_DIR, { recursive: true, mode: 0o700 });
const tighten = (file, mode) => { try { fs.chmodSync(file, mode); } catch { /* not ours to change, or not POSIX */ } };
tighten(DATA_DIR, 0o700);
tighten(VAULT_DIR, 0o700);

function serverKey() {
  const file = path.join(DATA_DIR, 'server.key');
  try {
    const key = fs.readFileSync(file);
    if (key.length !== 32) throw new Error(`${file} is damaged: expected 32 bytes. Restore it from a backup; without it no vault can be found.`);
    tighten(file, 0o600);
    return key;
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const key = crypto.randomBytes(32);
  // Written in full to a private temp file, then linked into place: a second server
  // starting at the same time sees either no server.key or the complete one.
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, key, { mode: 0o600, flag: 'wx' });
    fs.linkSync(tmp, file);
  } catch (e) {
    // Another server process created it first: use theirs.
    if (e.code === 'EEXIST') return serverKey();
    throw e;
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* already gone */ }
  }
  return key;
}
const SERVER_KEY = serverKey();

const vaultId = (apiKey) => crypto.createHmac('sha256', SERVER_KEY).update(apiKey).digest('hex').slice(0, 40);
const vaultFile = (id) => path.join(VAULT_DIR, `${id}.json`);
export const keyHint = (k) => `…${String(k).slice(-4)}`;
const newId = () => crypto.randomBytes(6).toString('hex');

// Vault format 1 (up to 1.0.3): scrypt with Node's defaults (N=16384, r=8, p=1), no
// associated data. Format 2: a stronger scrypt cost stored in the file, and the vault
// id bound to the ciphertext as AES-GCM associated data, so a vault file cannot be
// swapped in under another name. Format 1 vaults still open, and are rewritten as
// format 2 the next time they are saved (every sign-in saves).
export const KDF = { N: 2 ** 15, r: 8, p: 1 };
const KDF_V1 = { N: 2 ** 14, r: 8, p: 1 };
const KDF_LIMIT = { N: 2 ** 20, r: 16, p: 4 };
const aad = (id) => Buffer.from(`telnyx-edge-vault:2:${id}`);

function deriveKey(apiKey, salt, { N, r, p }) {
  if (![N, r, p].every(Number.isInteger) || N > KDF_LIMIT.N || r > KDF_LIMIT.r || p > KDF_LIMIT.p || N < 2 || (N & (N - 1)) !== 0) {
    return Promise.reject(new Error('Vault file has invalid key derivation settings'));
  }
  return new Promise((resolve, reject) => {
    crypto.scrypt(apiKey, Buffer.from(salt, 'base64'), 32, { N, r, p, maxmem: 256 * N * r + 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

function encrypt(key, obj, ad) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (ad) c.setAAD(ad);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return { iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), ct: ct.toString('base64') };
}

function decrypt(key, box, ad) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'), { authTagLength: 16 });
  if (ad) d.setAAD(ad);
  d.setAuthTag(Buffer.from(box.tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(box.ct, 'base64')), d.final()]).toString('utf8'));
}

const newSalt = () => crypto.randomBytes(16).toString('base64');

/** Open (or create) the vault that belongs to this API key. */
export async function openVault(apiKey) {
  const id = vaultId(apiKey);
  const file = vaultFile(id);
  let stored = null;
  try { stored = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (stored) {
    tighten(file, 0o600);
    if (stored.v === 2) {
      const key = await deriveKey(apiKey, stored.salt, stored.kdf || {});
      return { id, key, salt: stored.salt, kdf: stored.kdf, data: decrypt(key, stored.box, aad(id)), created: false };
    }
    if (stored.v !== 1 && stored.v !== undefined) throw new Error(`Vault format ${stored.v} is newer than this version of the app`);
    const oldKey = await deriveKey(apiKey, stored.salt, KDF_V1);
    const data = decrypt(oldKey, stored.box);
    const salt = newSalt();
    return { id, key: await deriveKey(apiKey, salt, KDF), salt, kdf: { ...KDF }, data, created: false, upgraded: true };
  }
  const salt = newSalt();
  return { id, key: await deriveKey(apiKey, salt, KDF), salt, kdf: { ...KDF }, data: { profiles: [], activeId: null, createdAt: Date.now() }, created: true };
}

/** Write the vault atomically: a private temp file, flushed, then renamed over the old one. */
export function saveVault(vault) {
  const target = vaultFile(vault.id);
  const tmp = `${target}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const json = JSON.stringify({ v: 2, kdf: vault.kdf, salt: vault.salt, box: encrypt(vault.key, vault.data, aad(vault.id)) });
  let fd;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeFileSync(fd, json);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmp, target);
  } catch (e) {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* already closed */ }
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

// ---------- profiles ----------

export const publicProfile = (p) => ({ id: p.id, name: p.name, color: p.color, keyHint: keyHint(p.apiKey), createdAt: p.createdAt, lastUsedAt: p.lastUsedAt || null, login: !!p.login });

function cleanName(name, fallback) {
  const n = String(name ?? '').trim().slice(0, 60);
  return n || fallback;
}

export function addProfile(vault, { name, apiKey, color, login = false }) {
  const data = vault.data;
  const profile = {
    id: newId(),
    name: cleanName(name, `Profile ${data.profiles.length + 1}`),
    apiKey,
    color: COLORS.includes(color) ? color : COLORS[data.profiles.length % COLORS.length],
    createdAt: Date.now(),
    login,
  };
  data.profiles.push(profile);
  return profile;
}

export function updateProfile(vault, id, patch) {
  const p = vault.data.profiles.find((x) => x.id === id);
  if (!p) throw Object.assign(new Error('Profile not found'), { status: 404 });
  if (patch.name !== undefined) p.name = cleanName(patch.name, p.name);
  if (patch.color !== undefined && COLORS.includes(patch.color)) p.color = patch.color;
  if (patch.apiKey) p.apiKey = patch.apiKey;
  return p;
}

export function removeProfile(vault, id) {
  const list = vault.data.profiles;
  const i = list.findIndex((x) => x.id === id);
  if (i < 0) throw Object.assign(new Error('Profile not found'), { status: 404 });
  if (list[i].login) throw Object.assign(new Error('This profile holds the key you signed in with and unlocks the vault, so it cannot be removed'), { status: 400 });
  list.splice(i, 1);
  if (vault.data.activeId === id) vault.data.activeId = list[0]?.id || null;
}

// ---------- sessions ----------

const sessions = new Map();

export function createSession(vault) {
  const token = crypto.randomBytes(32).toString('base64url');
  sessions.set(token, { vault, activeId: vault.data.activeId, createdAt: Date.now(), lastSeen: Date.now(), csrf: crypto.randomBytes(16).toString('hex') });
  return token;
}

export function getSession(token) {
  const s = typeof token === 'string' && token && sessions.get(token);
  if (!s) return null;
  const now = Date.now();
  if (now - s.lastSeen > IDLE_MS || now - s.createdAt > MAX_MS) { sessions.delete(token); return null; }
  s.lastSeen = now;
  // Another tab may have removed the active profile.
  if (!s.vault.data.profiles.some((p) => p.id === s.activeId)) s.activeId = s.vault.data.activeId || s.vault.data.profiles[0]?.id || null;
  return s;
}

export const endSession = (token) => (typeof token === 'string' ? sessions.delete(token) : false);

/** End every session of one vault (sign out everywhere). Returns how many ended. */
export function endVaultSessions(vaultId) {
  let n = 0;
  for (const [t, s] of sessions) if (s.vault.id === vaultId) { sessions.delete(t); n++; }
  return n;
}

/** Delete a vault file and end every session that has it open. */
export function deleteVault(vault) {
  fs.rmSync(vaultFile(vault.id), { force: true });
  endVaultSessions(vault.id);
}

/** Sessions of the same vault share one in-memory copy so edits are seen everywhere. */
export function liveVault(vault) {
  for (const s of sessions.values()) if (s.vault.id === vault.id) return s.vault;
  return vault;
}

export function activeProfile(session) {
  return session.vault.data.profiles.find((p) => p.id === session.activeId) || null;
}

setInterval(() => { for (const [t] of sessions) getSession(t); }, 10 * 60_000).unref();
