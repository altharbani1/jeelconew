import { InventoryTransaction } from '../types';

/** Old movements have no trustworthy historical purchase price. */
export function getMaterialIssueCost(transaction: InventoryTransaction): number | null {
    if (!Number.isFinite(transaction.unitCost) || transaction.unitCost! < 0
        || !Number.isFinite(transaction.quantity) || transaction.quantity <= 0) return null;
    return Math.round(transaction.quantity * transaction.unitCost! * 100) / 100;
}
