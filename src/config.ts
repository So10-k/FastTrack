import { resolve } from 'node:path';
import { z } from 'zod';

const secret = z.string().min(32);
const origin = z
  .string()
  .url()
  .refine((s) => {
    const u = new URL(s);
    return s === u.origin && ['https:', 'http:'].includes(u.protocol);
  }, 'Use a bare HTTP(S) origin with no trailing slash');
const positive = z.coerce.number().int().positive();

export function config(env: NodeJS.ProcessEnv = process.env) {
  const port = positive.max(65535).parse(env.FT_PORT ?? 8787);
  const base = origin.parse(env.FT_ORIGIN ?? 'http://127.0.0.1:' + port);
  const storage = z.enum(['disk', 's3']).parse(env.FT_STORAGE ?? 'disk');
  const admin = secret.parse(env.FT_ADMIN_TOKEN);
  const signing = secret.parse(env.FT_SIGNING_KEY);
  if (admin === signing) throw new Error('Use separate FT_ADMIN_TOKEN and FT_SIGNING_KEY');
  return {
    host: env.FT_HOST ?? '127.0.0.1',
    port,
    base,
    storage,
    admin,
    signing,
    path: resolve(env.FT_DATA || 'data'),
    officeSocket: env.FT_OFFICE_SOCKET ? resolve(env.FT_OFFICE_SOCKET) : undefined,
    limit: positive.max(50 * 1024 ** 3).parse(env.FT_MAX_BYTES ?? 1024 ** 3),
    quota: positive.parse(env.FT_QUOTA_BYTES ?? 50 * 1024 ** 3),
    stagingLimit: positive.parse(env.FT_STAGING_BYTES ?? 4 * 1024 ** 3),
    concurrency: positive.max(100).parse(env.FT_MAX_CONCURRENT_UPLOADS ?? 4),
    linkTTL: positive.max(604800).parse(env.FT_DEFAULT_LINK_TTL ?? 3600),
    publicTTL: z.coerce
      .number()
      .int()
      .min(0)
      .max(86400)
      .parse(env.FT_PUBLIC_TTL ?? 300),
    cors: (env.FT_CORS_ORIGINS || '')
      .split(',')
      .filter(Boolean)
      .map((v) => origin.parse(v.trim())),
    s3:
      storage === 's3'
        ? {
            endpoint: origin.parse(env.FT_S3_ENDPOINT),
            bucket: z.string().min(3).parse(env.FT_S3_BUCKET),
            region: env.FT_S3_REGION || 'us-east-1',
            credentials: {
              accessKeyId: z.string().min(1).parse(env.FT_S3_ACCESS_KEY),
              secretAccessKey: z.string().min(1).parse(env.FT_S3_SECRET_KEY),
            },
          }
        : undefined,
  };
}
export type Config = ReturnType<typeof config>;
