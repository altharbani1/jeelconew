export const PAGE_SIZE: number;
export const MAX_PAGES: number;
export class RecordConflictError extends Error {
  code: string;
  collection: string;
  recordId: string;
  constructor(collection: string, recordId: string);
}
export function isRecordConflict(error: unknown): boolean;
export function fetchAllKeysetPages<T>(
  fetchPage: (cursor: string | undefined, pageSize: number) => Promise<T[]>,
  options: { pageSize?: number; maxPages?: number; cursorOf: (row: T) => string | number | null | undefined },
): Promise<T[]>;
export function fetchAllRangePages<T>(
  fetchPage: (from: number, to: number) => Promise<T[]>,
  options?: { pageSize?: number; maxPages?: number },
): Promise<T[]>;
export function createKeyedQueue(): {
  run<T>(key: string, task: () => Promise<T>): Promise<T>;
  has(key: string): boolean;
};
export function safeLabel<T>(map: Record<string, T> | null | undefined, key: unknown, fallback?: T): T;
