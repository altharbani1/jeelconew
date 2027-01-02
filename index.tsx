import React from 'react';
import ReactDOM from 'react-dom/client';
import { LanguageProvider } from './contexts/LanguageContext';
import App from './App.tsx';
import { SupabaseAuthProvider } from './contexts/SupabaseAuthContext';
import { installErrorReporting } from './lib/errorReporting.ts';

installErrorReporting();
// PWA shell (assets only, no financial data) in production builds.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* shell is optional */ });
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