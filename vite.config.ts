import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

// Vite adds this environment variable to allowedHosts; keep one exact fallback for this sandbox when it is absent.
const additionalPreviewHosts = (process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS ?? '')
  .split(',')
  .map((host) => host.trim())
  .filter(Boolean);
const previewHostFallback = additionalPreviewHosts.length
  ? []
  : ['sb-2hv37w1rq162.vercel.run'];

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      allowedHosts: [
        'connect-github-to-chat-ledgerfx-trading-jou-ca398646eb37f205.v0.build',
        ...previewHostFallback,
        'sb-4kzst9jeglg3.vercel.run',
        'sb-2okb3w30zk4s.vercel.run',
        'sb-16xjrbu9gsks.vercel.run',
        'sb-5lnk9gker6sx.vercel.run',
        'sb-xqc42yg5bo0t.vercel.run',
        'sb-7bx3uhn15gjr.vercel.run',
        'sb-2bs02ciww5zf.vercel.run',
        'sb-1ceo5e8wmqkh.vercel.run',
        'sb-5fd634jwag9e.vercel.run',
      ],
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
