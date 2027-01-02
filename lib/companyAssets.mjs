// Company logo/stamp references, phone masking and activity-log merging.
//
// Root cause of the blank logo/stamp preview: the company config JSON
// stored a *signed* Storage URL (24h expiry) as if it were a durable
// reference, and the governance storage migration moved root-level
// objects under `<company_id>/`, so re-signing the extracted old root
// path failed and the expired URL stayed in the config — truthy (shown
// as "مرفوع") but unloadable (blank preview / broken stamp in prints).
// Durable form is now `storage:jilco-assets/<company_id>/<file>`; signed
// URLs are produced only for display and never saved back.

export const ASSET_REF_PREFIX = 'storage:jilco-assets/';

/** decodeURIComponent that never throws on a malformed stored value. */
function safeDecode(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

/**
 * True only for values an <img> can actually load: an inline data: URL
 * or an https: URL (a freshly signed Storage URL). A durable
 * `storage:` reference is NOT displayable and must never reach an
 * <img src> — that is what rendered as a broken logo/stamp.
 */
export function isDisplayableAssetUrl(value) {
  if (typeof value !== 'string') return false;
  const v = value.trim();
  return /^data:/i.test(v) || /^https:\/\//i.test(v);
}

/** Extract the storage object path from any stored logo/stamp value. */
export function storagePathFromValue(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const v = value.trim();
  if (v.startsWith('data:')) return null;
  if (v.startsWith(ASSET_REF_PREFIX)) {
    const path = v.slice(ASSET_REF_PREFIX.length).split('?')[0];
    return path ? safeDecode(path) : null;
  }
  const match = v.match(/\/jilco-assets\/([^?]+)/);
  if (match) return safeDecode(match[1]);
  // Bare object path saved by older builds (no scheme, no bucket name).
  if (!/^[a-z][a-z0-9+.-]*:/i.test(v) && /^[\w./-]+$/.test(v)
      && /\.(png|jpe?g|webp|gif)$/i.test(v)) return v;
  return null;
}

/** Candidate object paths to try signing, newest layout first. */
export function assetCandidatePaths(value, companyId) {
  const path = storagePathFromValue(value);
  if (!path) return [];
  const candidates = [path];
  // The live logo/stamp objects sit at the bucket root (the SQL-only
  // "move" in 20270102143000 was realigned back in 20270102200000),
  // while newer uploads land under `<company_id>/`. Try both layouts
  // whichever one the stored reference names, so one source resolves
  // in the company profile and in every printed document alike.
  if (companyId && !path.includes('/')) candidates.push(`${companyId}/${path}`);
  if (path.includes('/')) candidates.push(path.split('/').pop());
  return [...new Set(candidates)];
}

/** Durable reference to persist in config JSON (never a signed URL). */
export function assetReferenceForSave(value, companyId) {
  if (typeof value !== 'string' || !value.trim()) return value ?? null;
  if (value.startsWith('data:')) return value; // upload failed; keep inline copy
  const candidates = assetCandidatePaths(value, companyId);
  if (!candidates.length) return value;
  // Persist the path the reference actually names. Guessing the
  // company-folder variant here rewrote root-object refs to a
  // non-existent `<company_id>/…` object, so the next load could not
  // sign them and the profile claimed the asset was not uploaded.
  return ASSET_REF_PREFIX + candidates[0];
}

/**
 * Resolve a stored value to a displayable URL.
 * sign(path) -> Promise<string|null> creates a signed URL.
 * Returns { url, ref }: url is null when the object cannot be signed
 * (missing object / no read permission) while ref keeps the durable
 * reference so a later save never erases it.
 */
export async function resolveAssetValue(value, companyId, sign) {
  if (typeof value !== 'string' || !value.trim()) return { url: null, ref: null };
  if (value.startsWith('data:')) return { url: value, ref: value };
  const ref = assetReferenceForSave(value, companyId);
  for (const path of assetCandidatePaths(value, companyId)) {
    const signed = await sign(path).catch(() => null);
    // Never hand back a non-displayable value (e.g. a `storage:` ref
    // echoed by a failing signer) as if it were a loadable URL.
    if (isDisplayableAssetUrl(signed)) return { url: signed, ref };
  }
  // Unknown external https URL: leave as-is for display; it is not ours
  // to sign. A `storage:` reference, or one of our Storage URLs that
  // could not be re-signed, yields url:null with the ref preserved.
  if (/^https:\/\//i.test(value) && !storagePathFromValue(value)) {
    return { url: value, ref: value };
  }
  return { url: null, ref };
}

/** Normalize a whole company config for saving: refs, not signed URLs. */
export function configForSave(config, companyId) {
  if (!config || typeof config !== 'object') return config;
  const out = { ...config };
  for (const field of ['logo', 'stamp']) {
    const refKey = `${field}Ref`;
    const value = out[field] || out[refKey] || null;
    out[field] = value ? assetReferenceForSave(value, companyId) : null;
    delete out[refKey];
  }
  return out;
}

/** Mask a Saudi mobile for display: 0542684507 -> 054•••••07 */
export function maskPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  const local = digits.startsWith('966') ? `0${digits.slice(3)}` : digits;
  if (local.length < 7) return '••••';
  return `${local.slice(0, 3)}•••••${local.slice(-2)}`;
}

/** Strip secrets from a log line before it is cached or sent server-side. */
export function redactLogText(value) {
  return String(value || '')
    .replace(/(كلمة المرور|كلمه المرور|password|passwd|token|secret|api[_-]?key|otp|رمز التحقق|رمز الدخول)(\s*[:=]?\s*)\S+/gi, '$1$2••••••')
    .replace(/\b(?:sk|pk|sbp|ghp|github_pat)_[A-Za-z0-9_-]{8,}\b/g, '••••••')
    .replace(/\bSA\d{2}(?:\s?\d{4}){4}\s?\d{4}\b/g, 'SA••••••••••••••••••••••');
}

/**
 * Merge server audit rows with this device's immediate cache. The server
 * list is authoritative, but an empty/filtered server response must not
 * erase locally recorded activity (that rendered «السجلات» as zero), and
 * a just-recorded local event shows before the next server read.
 */
export function mergeActivityLogs(serverLogs, localLogs) {
  const server = Array.isArray(serverLogs) ? serverLogs : [];
  const local = Array.isArray(localLogs) ? localLogs : [];
  const key = log => [log.userId || '', log.action || '', log.details || '',
    String(log.timestamp || '').slice(0, 16)].join('|');
  const seen = new Set(server.map(key));
  const merged = [...server];
  for (const log of local) {
    if (!seen.has(key(log))) merged.push(log);
  }
  return merged.sort((a, b) =>
    String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
}
