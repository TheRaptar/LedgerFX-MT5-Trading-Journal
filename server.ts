import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { getDb } from './server/db.ts';
import { useNodeDatabase } from './server/dbNode.ts';
import { registerRoutes, securityHeaders } from './server/routes.ts';
import { configFromEnv, createNodeHost, expressMultiUser } from './server/hostNode.ts';
import type { AppLike } from './server/web.ts';

// Node entry point for local development / self-hosting. The Cloudflare deployment uses worker/index.ts
// and shares exactly the same routes (server/routes.ts).
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

async function startServer(): Promise<void> {
  const app = express();
  const httpServer = http.createServer(app);
  app.disable('x-powered-by');
  app.use((req, res, next) => securityHeaders(req as never, res as never, next));
  app.use(express.json({ limit: '25mb' }));

  const dataDir = path.resolve(process.cwd(), 'data');
  if (process.env.LEDGERFX_MULTIUSER === '1') {
    // Hosted multi-user mode: registry + one private database per user (see docs/ARCHITECTURE_MULTIUSER.md).
    if ((process.env.CREDENTIAL_ENCRYPTION_KEY ?? '').length < 32) throw new Error('CREDENTIAL_ENCRYPTION_KEY (32+ chars) is required in multi-user mode.');
    const node = createNodeHost({ dataDir, legacyFile: path.join(dataDir, 'ledgerfx.sqlite') });
    node.rebuildQueue();
    app.use('/api', expressMultiUser(node.host, configFromEnv(), node.openStore));
  } else {
    useNodeDatabase();
    getDb(); // initialise on boot
  }

  registerRoutes(app as unknown as AppLike);

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    // Attach the HMR WebSocket to the app's own HTTP server so it works through proxies
    // that only forward the app port (Vite's default separate port 24678 is unreachable there).
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: hmrDisabled ? false : { server: httpServer } },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`LedgerFX MT5 Journal Portal running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start LedgerFX server:', err);
  process.exit(1);
});
