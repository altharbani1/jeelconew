import { roundMoney } from './money.mjs';
export type CostCategory = 'material' | 'labor' | 'overhead' | 'other';
export type CostScope = 'per_elevator' | 'project';

export interface CostLine {
  id: string;
  name: string;
  category: CostCategory;
  quantity: number;
  unitCost: number;
  scope: CostScope;
}

export interface CostEstimateInput {
  lines: CostLine[];
  elevatorCount: number;
  /** Gross profit as a percentage of the selling price, not a cost markup. */
  marginPercent: number;
  taxPercent: number;
  contingencyPercent?: number;
}

export interface CalculatedCostLine extends CostLine {
  effectiveQuantity: number;
  totalCost: number;
}

export interface CostEstimateResult {
  lines: CalculatedCostLine[];
  materialCost: number;
  laborCost: number;
  overheadCost: number;
  otherCost: number;
  baseCost: number;
  contingencyAmount: number;
  totalCost: number;
  marginAmount: number;
  priceBeforeTax: number;
  taxAmount: number;
  grandTotal: number;
}

export interface PriceScenario {
  marginPercent: number;
  priceBeforeTax: number;
  profitAmount: number;
  taxAmount: number;
  grandTotal: number;
}

export interface TargetPriceAnalysis {
  priceBeforeTax: number;
  profitAmount: number;
  marginPercent: number;
  taxAmount: number;
  grandTotal: number;
  belowCost: boolean;
}

export interface SupplierOffer {
  id: string;
  supplierName: string;
  unitPrice: number;
  unit: string;
  leadDays: number;
  minimumQuantity?: number;
  shippingCost?: number;
  discountPercent?: number;
  taxPercent?: number;
  validUntil?: string;
}

export interface ComparedSupplierOffer extends SupplierOffer {
  orderedQuantity: number;
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  landedTotal: number;
  effectiveUnitPrice: number;
  expired: boolean;
}

export interface SupplierComparisonResult {
  offers: ComparedSupplierOffer[];
  cheapestId: string | null;
  fastestId: string | null;
}

const money = (value: number): number => roundMoney(value);

function finiteNonnegative(value: number, field: string): void {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${field} must be a finite non-negative number`);
}

function percent(value: number, field: string, maximum = 100): void {
  finiteNonnegative(value, field);
  if (value > maximum || (maximum === 100 && field === 'marginPercent' && value === 100)) {
    throw new Error(`${field} must be below or equal to ${maximum}`);
  }
}

/** Pricing is based on gross margin: margin = (sale - cost) / sale. */
export function calculateCostEstimate(input: CostEstimateInput): CostEstimateResult {
  if (!Number.isSafeInteger(input.elevatorCount) || input.elevatorCount < 1) {
    throw new Error('elevatorCount must be a positive integer');
  }
  percent(input.marginPercent, 'marginPercent');
  percent(input.taxPercent, 'taxPercent');
  percent(input.contingencyPercent ?? 0, 'contingencyPercent');

  const lines = input.lines.map(line => {
    if (!line.id?.trim() || !line.name?.trim()) throw new Error('Every cost line needs an id and name');
    if (!['material', 'labor', 'overhead', 'other'].includes(line.category)) throw new Error('Invalid cost category');
    if (!['per_elevator', 'project'].includes(line.scope)) throw new Error('Invalid cost scope');
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) throw new Error('Line quantity must be positive');
    finiteNonnegative(line.unitCost, 'unitCost');
    const effectiveQuantity = line.quantity * (line.scope === 'per_elevator' ? input.elevatorCount : 1);
    if (!Number.isFinite(effectiveQuantity)) throw new Error('Effective quantity is too large');
    const totalCost = money(effectiveQuantity * line.unitCost);
    if (!Number.isFinite(totalCost)) throw new Error('Line total is too large');
    return { ...line, effectiveQuantity, totalCost };
  });
  const categoryTotal = (category: CostCategory) => money(lines.filter(line => line.category === category)
    .reduce((sum, line) => sum + line.totalCost, 0));
  const materialCost = categoryTotal('material');
  const laborCost = categoryTotal('labor');
  const overheadCost = categoryTotal('overhead');
  const otherCost = categoryTotal('other');
  const baseCost = money(materialCost + laborCost + overheadCost + otherCost);
  const contingencyAmount = money(baseCost * (input.contingencyPercent ?? 0) / 100);
  const totalCost = money(baseCost + contingencyAmount);
  const priceBeforeTax = money(totalCost / (1 - input.marginPercent / 100));
  const marginAmount = money(priceBeforeTax - totalCost);
  const taxAmount = money(priceBeforeTax * input.taxPercent / 100);
  const grandTotal = money(priceBeforeTax + taxAmount);
  if (![baseCost, contingencyAmount, totalCost, priceBeforeTax, marginAmount, taxAmount, grandTotal]
    .every(Number.isFinite)) throw new Error('Calculated amount is too large');
  return { lines, materialCost, laborCost, overheadCost, otherCost, baseCost,
    contingencyAmount, totalCost, marginAmount, priceBeforeTax, taxAmount, grandTotal };
}

/** Reprice the same cost basis without changing any saved cost line. */
export function pricingScenarios(input: CostEstimateInput, margins: number[]): PriceScenario[] {
  return [...new Set(margins)].sort((a, b) => a - b).map(marginPercent => {
    const result = calculateCostEstimate({ ...input, marginPercent });
    return { marginPercent, priceBeforeTax: result.priceBeforeTax,
      profitAmount: result.marginAmount, taxAmount: result.taxAmount, grandTotal: result.grandTotal };
  });
}

/** A negotiated sale price is entered before output VAT. */
export function analyzeTargetPrice(result: CostEstimateResult, priceBeforeTax: number, taxPercent: number): TargetPriceAnalysis {
  finiteNonnegative(priceBeforeTax, 'priceBeforeTax');
  percent(taxPercent, 'taxPercent');
  const profitAmount = money(priceBeforeTax - result.totalCost);
  const marginPercent = priceBeforeTax === 0 ? 0 : money(profitAmount / priceBeforeTax * 100);
  const taxAmount = money(priceBeforeTax * taxPercent / 100);
  const grandTotal = money(priceBeforeTax + taxAmount);
  if (![profitAmount, marginPercent, taxAmount, grandTotal].every(Number.isFinite)) {
    throw new Error('Target sale price is too large');
  }
  return { priceBeforeTax, profitAmount, marginPercent, taxAmount, grandTotal,
    belowCost: priceBeforeTax < result.totalCost };
}

/** Compare offers for one product in one unit. Expired offers stay visible but cannot win. */
export function compareSupplierOffers(
  offers: SupplierOffer[], requestedQuantity: number, asOfDate = new Date().toISOString().slice(0, 10)
): SupplierComparisonResult {
  if (!Number.isFinite(requestedQuantity) || requestedQuantity <= 0) {
    throw new Error('requestedQuantity must be positive');
  }
  if (asOfDate && !/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) throw new Error('Invalid asOfDate');
  const units = new Set(offers.map(offer => offer.unit?.trim().toLowerCase()));
  if (units.size > 1) throw new Error('Supplier offers must use the same unit');
  const ids = new Set<string>();
  const compared = offers.map(offer => {
    if (!offer.id?.trim() || !offer.supplierName?.trim() || !offer.unit?.trim()) {
      throw new Error('Supplier offer needs id, supplier name, and unit');
    }
    if (ids.has(offer.id)) throw new Error('Duplicate supplier offer id');
    ids.add(offer.id);
    finiteNonnegative(offer.unitPrice, 'unitPrice');
    finiteNonnegative(offer.shippingCost ?? 0, 'shippingCost');
    percent(offer.discountPercent ?? 0, 'discountPercent');
    percent(offer.taxPercent ?? 0, 'taxPercent');
    if (!Number.isSafeInteger(offer.leadDays) || offer.leadDays < 0) throw new Error('leadDays must be a non-negative integer');
    const minimumQuantity = offer.minimumQuantity ?? 0;
    finiteNonnegative(minimumQuantity, 'minimumQuantity');
    if (offer.validUntil && !/^\d{4}-\d{2}-\d{2}$/.test(offer.validUntil)) throw new Error('Invalid validUntil');
    const orderedQuantity = Math.max(requestedQuantity, minimumQuantity);
    const subtotal = money(orderedQuantity * offer.unitPrice);
    const discountAmount = money(subtotal * (offer.discountPercent ?? 0) / 100);
    const taxableBase = money(subtotal - discountAmount + (offer.shippingCost ?? 0));
    const taxAmount = money(taxableBase * (offer.taxPercent ?? 0) / 100);
    const landedTotal = money(taxableBase + taxAmount);
    const effectiveUnitPrice = money(landedTotal / requestedQuantity);
    if (![subtotal, discountAmount, taxAmount, landedTotal, effectiveUnitPrice].every(Number.isFinite)) {
      throw new Error('Supplier offer amount is too large');
    }
    return { ...offer, orderedQuantity, subtotal, discountAmount, taxAmount, landedTotal,
      effectiveUnitPrice, expired: Boolean(offer.validUntil && offer.validUntil < asOfDate) };
  });
  const ranked = compared.sort((a, b) => Number(a.expired) - Number(b.expired)
    || a.landedTotal - b.landedTotal || a.leadDays - b.leadDays || a.supplierName.localeCompare(b.supplierName));
  const eligible = ranked.filter(offer => !offer.expired);
  const fastest = [...eligible].sort((a, b) => a.leadDays - b.leadDays || a.landedTotal - b.landedTotal)[0];
  return { offers: ranked, cheapestId: eligible[0]?.id ?? null, fastestId: fastest?.id ?? null };
}
