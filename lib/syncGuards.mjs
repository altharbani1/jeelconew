// Shared guards for cloud loading/saving: keyset paging without silent
// truncation, per-record save serialisation, and optimistic-lock conflicts.
// Pure logic (no Supabase/React) so it is unit-testable with node --test.

export const PAGE_SIZE = 500;
export const MAX_PAGES = 2000; // 1,000,000 rows ceiling; exceeding it is an error, never a silent cut.

export class RecordConflictError extends Error {
  constructor(collection, recordId) {
    super('تعارض حفظ: عدّل مستخدم آخر هذا السجل أثناء عملك. لم يُكتب فوق تعديله؛ حُدّثت البيانات لعرض أحدث نسخة، فراجعها ثم أعد إدخال تعديلك إن لزم.');
    this.name = 'RecordConflictError';
    this.code = 'RECORD_CONFLICT';
    this.collection = collection;
    this.recordId = recordId;
  }
}

export const isRecordConflict = (error) =>
  Boolean(error) && (error.code === 'RECORD_CONFLICT' || error.name === 'RecordConflictError');

/**
 * Fetch every row through keyset pages. `fetchPage(cursor)` must return rows
 * ordered ascending by the cursor key, restricted to key > cursor when a
 * cursor is given. Stops on a short/empty page; throws instead of looping
 * forever when the cursor fails to advance or the page ceiling is hit.
 */
export async function fetchAllKeysetPages(fetchPage, { pageSize = PAGE_SIZE, maxPages = MAX_PAGES, cursorOf } = {}) {
  if (typeof fetchPage !== 'function' || typeof cursorOf !== 'function') {
    throw new TypeError('fetchAllKeysetPages requires fetchPage and cursorOf');
  }
  const rows = [];
  let cursor;
  for (let page = 0; page < maxPages; page += 1) {
    const batch = await fetchPage(cursor, pageSize);
    if (!Array.isArray(batch)) throw new Error('Paged query returned a non-array page');
    if (batch.length === 0) return rows;
    rows.push(...batch);
    if (batch.length < pageSize) return rows;
    const next = cursorOf(batch[batch.length - 1]);
    if (next === undefined || next === null || next === '' || next === cursor) {
      throw new Error('Paged query cursor did not advance; aborting instead of looping');
    }
    cursor = next;
  }
  throw new Error(`Paged query exceeded ${maxPages} pages; aborting instead of truncating silently`);
}

/**
 * Range paging for queries whose stable order is not a single keyset column
 * (e.g. created_at desc, id desc). Same no-truncation contract.
 */
export async function fetchAllRangePages(fetchPage, { pageSize = PAGE_SIZE, maxPages = MAX_PAGES } = {}) {
  const rows = [];
  for (let page = 0; page < maxPages; page += 1) {
    const batch = await fetchPage(page * pageSize, page * pageSize + pageSize - 1);
    if (!Array.isArray(batch)) throw new Error('Paged query returned a non-array page');
    if (batch.length === 0) return rows;
    rows.push(...batch);
    if (batch.length < pageSize) return rows;
  }
  throw new Error(`Paged query exceeded ${maxPages} pages; aborting instead of truncating silently`);
}

/**
 * Serialise async work per key: two saves of the same record from this
 * session run one after another (the second sees the first's new version),
 * while different records still run in parallel.
 */
export function createKeyedQueue() {
  const tails = new Map();
  return {
    run(key, task) {
      const previous = tails.get(key) || Promise.resolve();
      const current = previous.catch(() => undefined).then(task);
      tails.set(key, current);
      const cleanup = () => { if (tails.get(key) === current) tails.delete(key); };
      current.then(cleanup, cleanup);
      return current;
    },
    has(key) { return tails.has(key); },
  };
}

/** Safe lookup in a status/label map: unknown legacy values never crash a screen. */
export function safeLabel(map, key, fallback) {
  if (map && key != null && Object.prototype.hasOwnProperty.call(map, key)) return map[key];
  return fallback !== undefined ? fallback : { label: String(key ?? 'غير معروف'), tone: 'neutral' };
}
