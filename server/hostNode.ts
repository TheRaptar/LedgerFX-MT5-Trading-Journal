import express from 'express';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { initRegistrySchema, registryOps } from './registry.ts';
import { openDatabase } from './dbNode.ts';
import { setQueueNotifier, userOps, listQueueEntries } from './userStore.ts';
import { tenantDbStore } from './db.ts';
import type { GatewayHost, GatewayRequest } from './gateway.ts';
import { authConfigFromEnv, createGateway } from './gateway.ts';
import type { SyncDb } from './syncDb.ts';
import { wakeWorker } from './wake.ts';

// Node/self-hosted multi-user host: one registry SQLite file plus one SQLite file per user.

export interface NodeHostOptions {
  dataDir: string;
  /** Path of the original single-owner database, adoptable by the first user who proves its old password. */
  legacyFile?: string;
}

export function createNodeHost(opts: NodeHostOptions) {
  fs.mkdirSync(path.join(opts.dataDir, 'users'), { recursive: true });
  const registryDb = new Database(path.join(opts.dataDir, 'registry.sqlite'));
  registryDb.pragma('journal_mode = WAL');
  registryDb.pragma('busy_timeout = 5000');
  const registry = registryDb as unknown as SyncDb;
  initRegistrySchema(registry);

  const stores = new Map<string, SyncDb>();
  const fileFor = (name: string) =>
    name === 'primary' && opts.legacyFile ? opts.legacyFile : path.join(opts.dataDir, 'users', `${name}.sqlite`);

  function openStore(name: string): SyncDb {
    let db = stores.get(name);
    if (!db) {
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(name)) throw new Error('Bad store name.');
      db = openDatabase(fileFor(name));
      stores.set(name, db);
      if (stores.size > 200) {
        const first = stores.keys().next().value as string;
        (stores.get(first) as unknown as { close(): void }).close();
        stores.delete(first);
      }
    }
    return db;
  }

  setQueueNotifier((store, accountId, due) => {
    if (due) registryOps.queueUpsert(registry, store, accountId, due);
    else registryOps.queueRemove(registry, store, accountId);
  });

  const legacyExists = () => Boolean(opts.legacyFile && fs.existsSync(opts.legacyFile));

  const host: GatewayHost = {
    async registry(op, ...args) {
      return (registryOps[op] as (...a: any[]) => any)(registry, ...args);
    },
    async user(storeName, op, ...args) {
      const db = openStore(storeName);
      return (userOps[op] as (...a: any[]) => any)(db, { storeName }, ...args);
    },
    wakeWorker,
    get legacyStoreName() {
      return legacyExists() ? 'primary' : null;
    },
    async legacyAdoptable() {
      return legacyExists() && !openStore('primary').prepare('SELECT 1 FROM user_profile WHERE id = 1').get();
    },
    async dropStore(name) {
      const db = stores.get(name);
      if (db) (db as unknown as { close(): void }).close();
      stores.delete(name);
      for (const suffix of ['', '-wal', '-shm']) fs.rmSync(`${fileFor(name)}${suffix}`, { force: true });
    },
  };

  /** Rebuilds registry queue rows from stores on boot (e.g. after restoring a backup of the registry-less data dir). */
  function rebuildQueue() {
    const dir = path.join(opts.dataDir, 'users');
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.sqlite')) continue;
      const name = f.replace(/\.sqlite$/, '');
      for (const e of listQueueEntries(openStore(name))) registryOps.queueUpsert(registry, name, e.accountId, e.nextDueUtc);
    }
  }

  return { host, registry, openStore, rebuildQueue, close: () => registryDb.close() };
}

export function configFromEnv() {
  return {
    sessionSecret: process.env.SESSION_SIGNING_SECRET ?? '',
    workerToken: process.env.WORKER_TOKEN?.trim() || undefined,
    backupToken: process.env.BACKUP_TOKEN?.trim() || undefined,
    turnstileSecret: process.env.TURNSTILE_SECRET?.trim() || undefined,
    ...authConfigFromEnv(process.env),
    registerLimitPerHour: Number(process.env.REGISTER_LIMIT_PER_HOUR) || undefined,
  };
}

/** Express middleware wiring the gateway in front of the per-user routes. */
export function expressMultiUser(host: GatewayHost, cfg: import('./gateway.ts').GatewayConfig = configFromEnv(), openStore: (n: string) => SyncDb) {
  const gateway = createGateway(host, cfg);
  const appleForm = express.urlencoded({ extended: false, limit: '12kb', parameterLimit: 8 });
  return async (req: any, res: any, next: (e?: unknown) => void) => {
    try {
      const pathOnly = String(req.originalUrl).split('?')[0];
      const search = String(req.originalUrl).includes('?') ? '?' + String(req.originalUrl).split('?').slice(1).join('?') : '';
      if (pathOnly === '/api/auth/oauth/apple/callback' && req.method === 'POST') {
        if (!req.is('application/x-www-form-urlencoded')) { res.status(415).json({ error: 'Invalid callback content type.' }); return; }
        await new Promise<void>((resolve, reject) => appleForm(req, res, (err) => err ? reject(err) : resolve()));
      }
      const gr: GatewayRequest = {
        method: req.method, path: pathOnly, query: new URLSearchParams(search), body: req.body, ip: req.ip,
        secure: req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https',
        headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v[0] : (v as string | undefined)])),
      };
      const handled = await gateway.handle(gr);
      if (handled) {
        for (const [k, v] of Object.entries(handled.headers ?? {})) res.setHeader(k, v);
        res.status(handled.status).json(handled.body);
        return;
      }
      const target = gateway.route(gr);
      if ('error' in target) {
        res.status(target.error.status).json(target.error.body);
        return;
      }
      delete req.headers['x-ledgerfx-session'];
      delete req.headers['x-ledgerfx-store'];
      req.headers['x-ledgerfx-store'] = target.storeName;
      if (target.token && !target.path.startsWith('/api/ingest')) req.headers['x-ledgerfx-session'] = target.token;
      req.url = target.path.replace(/^\/api/, '') + search;
      tenantDbStore.run(openStore(target.storeName), () => next());
    } catch (err) {
      next(err);
    }
  };
}
