import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(() => {
    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
      },
      plugins: [react()],
      // B-06: no server secret is ever defined into the browser bundle.
      // Gemini is called only through netlify/functions/gemini-spec.mjs.
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      },
      build: {
        // Warn early; scripts/check-bundle.mjs enforces the hard budget in CI.
        chunkSizeWarningLimit: 700,
        rollupOptions: {
          output: {
            // Stable vendor chunks cache across deploys; feature sections
            // stay lazy via React.lazy in App.tsx (C-05).
            manualChunks: {
              'react-vendor': ['react', 'react-dom'],
              'supabase-vendor': ['@supabase/supabase-js'],
            },
          },
        },
      },
    };
});
