export const sanitizeErrorText: (value: unknown, max?: number) => string;
export function buildErrorReport(input?: {
  context?: string; error?: unknown; view?: string; version?: string; at?: string;
}): { kind: string; context: string; message: string; stack: string; view: string; version: string; at: string };
