export function formatInvoiceMoney(value: number): string;
export function calculateInvoiceAmounts(items: Array<{ total?: number }>, discountAmount?: number, isTaxInclusive?: boolean): {
  subtotal: number;
  discount: number;
  taxableAmount: number;
  baseAmount: number;
  taxAmount: number;
  grandTotal: number;
};
export function amountInArabicWords(amount: number): string;
export function calculateInvoiceLine(item: { quantity?: number; unitPrice?: number; discount?: number }, isTaxInclusive?: boolean): {
  gross: number; discount: number; net: number; taxable: number; taxAmount: number; total: number;
};
export function zatcaQrText(input: { sellerName: string; vatNumber: string; timestamp: string; total: number; taxAmount: number }): string;
export function roundInvoiceMoney(value: unknown): number;
export function isTaxInclusiveFlag(value: unknown): boolean;
export function allocateInvoiceLineTaxes(items: Array<{ quantity?: number; unitPrice?: number; discount?: number }>, discountAmount?: number, isTaxInclusive?: boolean, targetTaxAmount?: number): Array<{
  gross: number; discount: number; net: number; taxable: number; taxAmount: number; total: number;
}>;
