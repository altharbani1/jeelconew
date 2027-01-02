export const ASSET_REF_PREFIX: string;
export function isDisplayableAssetUrl(value: unknown): boolean;
export function storagePathFromValue(value: unknown): string | null;
export function assetCandidatePaths(value: unknown, companyId?: string | null): string[];
export function assetReferenceForSave(value: unknown, companyId?: string | null): string | null;
export function resolveAssetValue(
  value: unknown,
  companyId: string | null | undefined,
  sign: (path: string) => Promise<string | null>,
): Promise<{ url: string | null; ref: string | null }>;
export function configForSave<T>(config: T, companyId?: string | null): T;
export function maskPhone(phone: unknown): string;
export function redactLogText(value: unknown): string;
export function mergeActivityLogs<T extends { userId?: string; action?: string; details?: string; timestamp?: string }>(
  serverLogs: T[] | null | undefined,
  localLogs: T[] | null | undefined,
): T[];
