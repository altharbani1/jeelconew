import React from 'react';
import ReactDOM from 'react-dom/client';
import { LanguageProvider } from './contexts/LanguageContext';
import App from './App.tsx';
import { SupabaseAuthProvider } from './contexts/SupabaseAuthContext';
import { installErrorReporting } from './lib/errorReporting.ts';

installErrorReporting();
// PWA shell (assets only, no financial data) in production builds.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  // A tab left open across a deploy keeps running the old bundle until
  // reload; when a new worker takes control, say so and offer the
  // reload instead of silently serving stale screens. No forced reload:
  // unsaved form input in the open tab must not be lost. The first
  // install (no previous controller) is not an update, so stay quiet.
  const hadController = Boolean(navigator.serviceWorker.controller);
  let updateNoticeShown = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || updateNoticeShown) return;
    updateNoticeShown = true;
    const notice = document.createElement('div');
    notice.setAttribute('role', 'status');
    notice.dir = 'rtl';
    notice.style.cssText = 'position:fixed;inset-inline:12px;bottom:12px;z-index:10001;display:flex;flex-wrap:wrap;align-items:center;gap:8px;border:1px solid #0f766e;border-radius:8px;background:#fff;padding:10px 12px;font:700 13px system-ui,sans-serif;color:#0f172a;box-shadow:0 8px 24px rgba(0,0,0,.18)';
    const text = document.createElement('span');
    text.textContent = 'يتوفر تحديث جديد للنظام. حدّث الصفحة لاستخدام أحدث نسخة.';
    const reloadButton = document.createElement('button');
    reloadButton.type = 'button';
    reloadButton.textContent = 'تحديث الآن';
    reloadButton.style.cssText = 'border:0;border-radius:6px;background:#0f766e;color:#fff;padding:6px 14px;font:inherit;cursor:pointer';
    reloadButton.addEventListener('click', () => window.location.reload());
    const dismissButton = document.createElement('button');
    dismissButton.type = 'button';
    dismissButton.textContent = 'لاحقًا';
    dismissButton.style.cssText = 'border:1px solid #cbd5e1;border-radius:6px;background:#fff;color:#0f172a;padding:6px 14px;font:inherit;cursor:pointer';
    dismissButton.addEventListener('click', () => notice.remove());
    notice.append(text, reloadButton, dismissButton);
    document.body.appendChild(notice);
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then(registration => registration.update())
      .catch(() => { /* shell is optional */ });
  });
}

const rootElement = document.getElementById('root');
if (rootElement) {
  const root = ReactDOM.createRoot(rootElement);
  root.render(
    <React.StrictMode>
      <SupabaseAuthProvider>
        <LanguageProvider>
          <App />
        </LanguageProvider>
      </SupabaseAuthProvider>
    </React.StrictMode>
  );
}