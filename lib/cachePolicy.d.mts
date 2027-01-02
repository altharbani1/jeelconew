export const MAX_CACHE_CHARS: number;
export const cacheScope: (companyId?: string | null, userId?: string | null) => string | undefined;
export const scopedCacheKey: (collection: string, scope?: string) => string | null;
export const shouldCacheSerialized: (serialized: unknown) => boolean;
export function writeScopedCache(storage: Storage, key: string | null, records: unknown): boolean;
export function clearScopedCaches(storage: Storage, scope?: string): number;
