export const VIEW_CONTEXTS: Record<string, string[]>;
export const ALL_VIEWS: string[];
export const isValidView: (view: unknown) => boolean;
export function contextsForViews(views: Iterable<string>): Set<string>;
export function viewFromSearch(search: string): string;
