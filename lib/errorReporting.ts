import { buildErrorReport } from './errorReportPayload.mjs';

/**
 * Production error visibility (C-03) without a paid service by default:
 * every report is logged structured to the console, kept in a small local
 * ring buffer (last 50, sanitized), and — only when the deployment sets
 * VITE_ERROR_REPORT_URL — beaconed to that endpoint. Point that variable
 * at Sentry/a webhook when Mohammed approves a monitoring service; no
 * code change is needed. Payloads are sanitized in errorReportPayload.mjs.
 */
const BUFFER_KEY = 'jilco_error_reports';
const MAX_BUFFER = 50;
let installed = false;

export function reportError(context: string, error: unknown): void {
  try {
    const view = new URLSearchParams(window.location.search).get('view') || '';
    const report = buildErrorReport({ context, error, view, version: '1.0.0' });
    console.error('[jeelco-error]', report);
    try {
      const previous = JSON.parse(localStorage.getItem(BUFFER_KEY) || '[]');
      const next = [...(Array.isArray(previous) ? previous : []), report].slice(-MAX_BUFFER);
      localStorage.setItem(BUFFER_KEY, JSON.stringify(next));
    } catch { /* buffer is best-effort */ }
    const endpoint = import.meta.env.VITE_ERROR_REPORT_URL as string | undefined;
    if (endpoint) {
      const body = JSON.stringify(report);
      if (!navigator.sendBeacon?.(endpoint, new Blob([body], { type: 'application/json' }))) {
        void fetch(endpoint, { method: 'POST', body, headers: { 'Content-Type': 'application/json' }, keepalive: true })
          .catch(() => { /* reporting must never break the app */ });
      }
    }
  } catch { /* reporting must never break the app */ }
}

export function installErrorReporting(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', event => reportError('window.error', event.error || event.message));
  window.addEventListener('unhandledrejection', event => reportError('unhandledrejection', event.reason));
  // A lazy chunk from before a deploy can 404 in a long-open tab (C-15):
  // reload once to pick up the new build instead of erroring the section.
  window.addEventListener('vite:preloadError', event => {
    event.preventDefault();
    const key = 'jilco_chunk_reload_at';
    const last = Number(sessionStorage.getItem(key) || 0);
    if (Date.now() - last > 60_000) {
      sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
    } else {
      reportError('vite:preloadError', new Error('chunk load failed after reload'));
    }
  });
}
