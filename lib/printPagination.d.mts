export const A4: { widthMm: number; heightMm: number };
export const PRINT_GEOMETRY: Record<string, { contentWidthMm: number; contentHeightMm: number }>;
export function paginateRows(rowHeightsMm: number[], opts?: { contentHeightMm?: number; headerMm?: number; firstPageReservedMm?: number; lastPageReservedMm?: number }): number[][];
export function overflowMm(contentMm: number, limitMm: number): number;
