export function normalizeArabicDigits(value: unknown): string;
export function normalizeNameKey(value: unknown): string;
export function receivablesBreakdown(rows?: any[]): {
  invoiceTotal: number; claimTotal: number; debitNoteTotal: number;
  grossTotal: number; creditBalance: number; netTotal: number;
  invoiceCount: number; claimCount: number; debitNoteCount: number;
};
export function resolveProjectContract(project: any, contracts?: any[]): {
  contract: any; linkedBy: 'id' | 'number' | null; ambiguous: boolean;
  missing: boolean; unlinked?: boolean;
};
export function projectContractWarning(project: any, contracts?: any[]): string;
export function purchaseBalance(invoice: any, payments?: any[]): {
  grandTotal: number; paid: number; due: number; overpaid: number; isOverpaid: boolean;
};
export function validateSupplierPayment(input?: {
  amount?: number; invoice?: any; payments?: any[]; exceptPaymentId?: string;
}): { ok: boolean; reason: string; due: number | null; overBy: number };
export function warrantyDuplicateKey(warranty: any): string;
export function warrantyDuplicateGroups(warranties?: any[]): Array<{
  key: string; byContract: boolean; certificates: any[]; certificateNumbers: string[];
}>;
export function findWarrantyContractConflict(candidate: any, warranties?: any[]): any;
export function phoneKeyOf(value: unknown): string;
export function isValidSaudiMobile(value: unknown): boolean;
export function customerDataQuality(customers?: any[]): {
  total: number; flaggedCount: number;
  counts: Record<string, number>; flags: Record<string, string[]>;
};
