import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isDev = process.env.NODE_ENV !== 'production';

// What the page may load and connect to. Keys live in localStorage, so a script that should not be there must not run or phone home.
const csp = [
  "default-src 'self'",
  // 'wasm-unsafe-eval' lets the on-device search model run (WebAssembly); it does not allow eval of text
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'" + (isDev ? " 'unsafe-eval'" : ''),
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self' wss://streaming.assemblyai.com wss://streaming-tts.assemblyai.com wss://tts.us.assemblyai.com wss://agents.assemblyai.com https://*.supabase.co wss://*.supabase.co" + (isDev ? ' ws://localhost:* http://localhost:*' : ''),
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // a self-contained server for the Docker image; `next start` and Vercel are unchanged
  output: process.env.STAY_STANDALONE ? 'standalone' : undefined,
  outputFileTracingRoot: __dirname,
  // the server's meaning guard: the engine is loaded from node_modules, and it and the model go with the API routes
  serverExternalPackages: ['onnxruntime-web'],
  outputFileTracingIncludes: {
    '/api/**': ['./models/safety/**', './node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.{wasm,mjs}', './node_modules/onnxruntime-web/dist/ort.wasm.{mjs,min.mjs,min.js,js}'],
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(self), microphone=(self), geolocation=(), display-capture=(self)',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
