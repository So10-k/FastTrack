import { existsSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { config } from './config.js';
import { build } from './http.js';
import { Storage } from './storage.js';
process.umask(0o077);
if (existsSync('.env')) process.loadEnvFile('.env');
const cfg = config();
if (cfg.s3) {
  const storage = new Storage(cfg);
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        await storage.ready();
        break;
      } catch {
        if (attempt === 20)
          throw new Error('Cannot access S3 bucket. Check the endpoint, bucket name and credentials.');
        if (attempt === 0) console.log('Waiting for S3 storage…');
        await wait(1500);
      }
    }
  } finally {
    storage.close();
  }
}
const app = await build(cfg);
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    void app.close();
  });
await app.listen({ host: cfg.host, port: cfg.port });
console.log('FastTrack ready at ' + cfg.base + ' (' + cfg.storage + ')');
