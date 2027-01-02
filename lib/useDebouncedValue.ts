import { useEffect, useState } from 'react';

/** Debounce a fast-changing value (search text) so filtering a large
 *  in-memory list runs after typing pauses, not on every keystroke (C-07).
 *  The input itself stays controlled by the immediate value. */
export function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
