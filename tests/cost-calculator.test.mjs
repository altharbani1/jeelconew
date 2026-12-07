import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeTargetPrice, calculateCostEstimate, compareSupplierOffers, pricingScenarios } from '../lib/costCalculator.ts';

test('gross margin, tax, contingency and elevator scope produce a traceable price', () => {
  const result = calculateCostEstimate({
    elevatorCount: 2,
    marginPercent: 25,
    taxPercent: 15,
    contingencyPercent: 10,
    lines: [
      { id: 'm', name: 'محرك', category: 'material', quantity: 1, unitCost: 100, scope: 'per_elevator' },
      { id: 'l', name: 'تركيب', category: 'labor', quantity: 1, unitCost: 50, scope: 'per_elevator' },
      { id: 'o', name: 'نقل', category: 'overhead', quantity: 1, unitCost: 100, scope: 'project' },
    ],
  });
  assert.deepEqual(result.lines.map(line => line.effectiveQuantity), [2, 2, 1]);
  assert.equal(result.baseCost, 400);
  assert.equal(result.contingencyAmount, 40);
  assert.equal(result.totalCost, 440);
  assert.equal(result.priceBeforeTax, 586.67);
  assert.equal(result.marginAmount, 146.67);
  assert.equal(result.taxAmount, 88);
  assert.equal(result.grandTotal, 674.67);
});

test('invalid cost inputs fail before a quote can be priced', () => {
  const base = { lines: [], elevatorCount: 1, marginPercent: 25, taxPercent: 15 };
  assert.throws(() => calculateCostEstimate({ ...base, marginPercent: 100 }), /marginPercent/);
  assert.throws(() => calculateCostEstimate({ ...base, elevatorCount: 0 }), /elevatorCount/);
  assert.throws(() => calculateCostEstimate({ ...base, lines: [
    { id: 'x', name: 'x', category: 'material', quantity: -1, unitCost: 1, scope: 'project' },
  ] }), /quantity/);
});

test('supplier ranking includes minimum order, freight, discount, VAT and lead time', () => {
  const result = compareSupplierOffers([
    { id: 'a', supplierName: 'أ', unitPrice: 100, unit: 'حبة', leadDays: 2, shippingCost: 50, taxPercent: 15 },
    { id: 'b', supplierName: 'ب', unitPrice: 90, unit: 'حبة', leadDays: 8, minimumQuantity: 3,
      discountPercent: 10, shippingCost: 10, taxPercent: 15 },
    { id: 'c', supplierName: 'ج', unitPrice: 50, unit: 'حبة', leadDays: 1, validUntil: '2025-01-01' },
  ], 2, '2026-12-07');
  assert.equal(result.cheapestId, 'a');
  assert.equal(result.fastestId, 'a');
  assert.deepEqual(result.offers.map(offer => offer.id), ['a', 'b', 'c']);
  assert.equal(result.offers[0].landedTotal, 287.5);
  assert.equal(result.offers[1].orderedQuantity, 3);
  assert.equal(result.offers[1].landedTotal, 290.95);
  assert.equal(result.offers[2].expired, true);
});

test('supplier prices in different units cannot be ranked together', () => {
  assert.throws(() => compareSupplierOffers([
    { id: 'a', supplierName: 'أ', unitPrice: 12, unit: 'متر', leadDays: 2 },
    { id: 'b', supplierName: 'ب', unitPrice: 10, unit: 'حبة', leadDays: 1 },
  ], 1), /same unit/);
});

test('pricing scenarios and negotiated price use the same cost basis', () => {
  const input = { elevatorCount: 2, marginPercent: 25, taxPercent: 15, contingencyPercent: 0,
    lines: [{ id: 'm', name: 'مادة', category: 'material', quantity: 1, unitCost: 100, scope: 'per_elevator' }] };
  const scenarios = pricingScenarios(input, [30, 20, 25, 20]);
  assert.deepEqual(scenarios.map(row => row.marginPercent), [20, 25, 30]);
  assert.equal(scenarios[1].priceBeforeTax, 266.67);
  const cost = calculateCostEstimate(input);
  const negotiated = analyzeTargetPrice(cost, 180, 15);
  assert.deepEqual(negotiated, { priceBeforeTax: 180, profitAmount: -20, marginPercent: -11.11,
    taxAmount: 27, grandTotal: 207, belowCost: true });
  assert.throws(() => analyzeTargetPrice(cost, -1, 15), /priceBeforeTax/);
});
