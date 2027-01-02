// Error-report payload shaping (C-03): structured, capped, and stripped of
// anything that looks like an email, phone, token or long digit run, so a
// report can leave the browser without carrying customer data.
const PATTERNS = [
  [/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]'],
  [/\b(?:\+?966|0)?5\d{8}\b/g, '[phone]'],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, '[token]'],
  [/\b\d{10,}\b/g, '[number]'],
];
export const sanitizeErrorText = (value, max = 500) => {
  let text = String(value ?? '');
  for (const [pattern, replacement] of PATTERNS) text = text.replace(pattern, replacement);
  return text.slice(0, max);
};
export function buildErrorReport({ context, error, view, version, at } = {}) {
  const err = error instanceof Error ? error : new Error(String(error ?? 'unknown'));
  return {
    kind: 'jeelco-finance-error',
    context: sanitizeErrorText(context || 'app', 80),
    message: sanitizeErrorText(err.message),
    stack: sanitizeErrorText(err.stack || '', 1500),
    view: sanitizeErrorText(view || '', 40),
    version: sanitizeErrorText(version || '', 20),
    at: at || new Date().toISOString(),
  };
}
