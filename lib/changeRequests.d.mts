export const CHANGE_REQUEST_FIELD_LABELS: Record<string, string>;
export function changeRequestAgeHours(request: any, now?: number): number;
export function isChangeRequestOverdue(request: any, now?: number): boolean;
export function sortChangeRequests(requests: any[], now?: number): any[];
export function summarizeChangeRequests(requests: any[], now?: number): {
  pending: number; overdue: number;
  approvedThisWeek: number; rejectedThisWeek: number;
};
export function changeRequestDiffRows(request: any): Array<{
  field: string; label: string; before: any; after: any;
}>;
export const CHANGE_REQUEST_STATUS_LABELS: Record<string, string>;
