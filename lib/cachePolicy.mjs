// Local-cache policy (C-02/C-14). The cloud is authoritative; the cache is
// only a fast first paint. It is scoped to company+user, capped per
// collection, and every write is failure-proof: a full localStorage quota
// must never turn a successful cloud load into a sync error.
export const MAX_CACHE_CHARS = 1_500_000;

export const cacheScope = (companyId, userId) =>
  companyId && userId ? `${companyId}:${userId}` : undefined;

export const scopedCacheKey = (collection, scope) =>
  scope && !collection.startsWith('jilco_maintenance_') ? `${collection}::${scope}` : null;

export const shouldCacheSerialized = (serialized) =>
  typeof serialized === 'string' && serialized.length <= MAX_CACHE_CHARS;

/** Write records to cache if they fit; oversize collections are not cached
 *  at all (a partial cache would paint a misleading subset). Returns true
 *  when cached. Never throws. */
export function writeScopedCache(storage, key, records) {
  if (!key) return false;
  try {
    const serialized = JSON.stringify(records);
    if (!shouldCacheSerialized(serialized)) { storage.removeItem(key); return false; }
    storage.setItem(key, serialized);
    return true;
  } catch {
    try { storage.removeItem(key); } catch { /* storage unavailable */ }
    return false;
  }
}

/** Remove every cache entry belonging to one company:user scope (logout /
 *  identity switch), leaving other scopes and unrelated keys untouched. */
export function clearScopedCaches(storage, scope) {
  if (!scope) return 0;
  const suffix = `::${scope}`;
  const keys = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key && key.endsWith(suffix)) keys.push(key);
  }
  keys.forEach(key => { try { storage.removeItem(key); } catch { /* ignore */ } });
  return keys.length;
}
