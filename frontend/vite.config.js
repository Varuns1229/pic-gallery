import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// VITE_ENVIRONMENT in .env picks the SSO callback URL for `npm run dev`, and the app is served from the folder
// that holds it:
//   development → http://localhost:4200/callback               → base "/"               (npm run dev on port 4200)
//   production  → https://noah.niit.com/art_of_impact/callback → base "/art_of_impact/"
// `npm run build` always makes the production build (→ backend/public), whatever .env says, because the
// backend serves it under "/art_of_impact" — a development build there would load no scripts.
export default defineConfig(({ command, mode }) => {
  if (command === 'build') process.env.VITE_ENVIRONMENT = 'production';
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const isDev = env.VITE_ENVIRONMENT === 'development';
  // Defaults, so local development works without these in .env
  const devCallback = env.VITE_REDIRECTURL_DEVELOPMENT || 'http://localhost:4200/callback';
  const prodCallback = env.VITE_REDIRECTURL_PRODUCTION || 'https://noah.niit.com/art_of_impact/callback';
  const callback = isDev ? devCallback : prodCallback;
  const base = new URL(callback).pathname.replace(/callback\/?$/, '');
  const backendBase = new URL(prodCallback).pathname.replace(/\/callback\/?$/, '');

  return {
    base,
    plugins: [react()],
    build: {
      outDir: '../backend/public',
      emptyOutDir: true,
    },
    server: {
      port: 4200,
      strictPort: true, // the SSO callback is registered for exactly this port
      proxy: {
        // <base>api/... → backend's <backendBase>/api/... on :8080; its session cookie is re-scoped to this origin
        [base + 'api']: {
          target: 'http://localhost:8080',
          rewrite: (p) => backendBase + p.slice(base.length - 1),
          cookiePathRewrite: { [backendBase]: '/' },
        },
      },
    },
  };
});
