// Types for the pure tax-note logic (C-04); records stay loosely typed
// because they arrive from JSONB, but call signatures are now checked.
export const TAX_NOTES_COLLECTION: string;
export const isIssuedTaxNote: (note: any) => boolean;
export const taxNoteSign: (note: any) => number;
export const calculateTaxNoteAmounts: (items: any[], discountAmount?: number, isTaxInclusive?: boolean) => any;
export const invoiceOriginalAmounts: (invoice: any) => any;
export const issuedNotesForInvoice: (notes: any[], invoiceNumber: string) => any[];
export const adjustedInvoiceAmounts: (invoice: any, notes?: any[]) => any;
export const derivedInvoiceStatus: (invoice: any, notes?: any[], today?: string) => string;
export const nextTaxNoteNumber: (notes: any[], kind: string, year: number) => string;
export const validateTaxNoteAgainstInvoice: (input: { note: any; invoice: any; notes?: any[] }) => string | null;
export const taxNotesPeriodEffect: (notes: any[], inRange: (date: string) => boolean) => any;
