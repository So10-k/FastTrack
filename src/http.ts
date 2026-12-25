import Fastify, { type FastifyRequest, type FastifyReply } from 'fastify';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Readable } from 'node:stream';
import { contentType } from 'mime-types';
import { z } from 'zod';
import type { Config } from './config.js';
import {
  ApiError,
  check,
  id,
  nameOf,
  permissions,
  prefix,
  requireAdmin,
  ttl,
  uploadSchema,
  visibility,
} from './core.js';
import { Sessions } from './sessions.js';
import { Service } from './service.js';
import { makeTools } from './tools.js';

const params = z.object({ id });
const objectId = (req: FastifyRequest) => params.parse(req.params).id;
const signature = (req: FastifyRequest) => z.object({ sig: z.string() }).parse(req.query).sig;
const getToken = (req: FastifyRequest) => {
  const auth = req.headers.authorization;
  if (!auth?.startsWith('Bearer ')) throw new ApiError(401, 'A bearer access key is required');
  return auth.slice(7);
};
function byteRange(header: string, size: number) {
  const result = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!result || (!result[1] && !result[2])) return;
  const start = result[1] ? Number(result[1]) : Math.max(0, size - Number(result[2]));
  const end = result[1] && result[2] ? Math.min(size - 1, Number(result[2])) : size - 1;
  if (start <= end && start < size) return { start, end };
}
export async function build(cfg: Config) {
  const app = Fastify({
    logger: false,
    bodyLimit: 2 * 1024 ** 2,
    requestTimeout: 15 * 60 * 1000,
    routerOptions: { maxParamLength: 1024 },
  });
  const service = new Service(cfg);
  const cat = service.catalog;
  const sessions = new Sessions();
  const user = (r: FastifyRequest) => {
    const token = getToken(r);
    return sessions.valid(token) ? cat.admin : cat.auth(token);
  };
  const admin = (r: FastifyRequest) => requireAdmin(user(r));
  try {
    await service.start();
  } catch (error) {
    service.close();
    throw error;
  }
  app.addHook('onClose', async () => service.close());
  await app.register(multipart, { limits: { files: 1, parts: 3, fileSize: cfg.limit + 1, fields: 2 } });
  await app.register(rateLimit, { global: false, max: 600, timeWindow: 60000 });
  app.addHook('onRequest', async (req, reply) => {
    reply.headers({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
    });
    const origin = req.headers.origin;
    if (req.url.startsWith('/put/') && origin && cfg.cors.includes(origin)) {
      reply
        .header('Access-Control-Allow-Origin', origin)
        .header('Vary', 'Origin')
        .header('Access-Control-Expose-Headers', 'Upload-Offset');
    } else if (req.url.startsWith('/f/') || req.url === '/openapi.json') {
      reply
        .header('Access-Control-Allow-Origin', '*')
        .header(
          'Access-Control-Expose-Headers',
          'ETag, Content-Range, Content-Disposition, Accept-Ranges',
        );
    } else if (origin && origin !== cfg.base) {
      throw new ApiError(403, 'Cross-origin request not allowed');
    }
  });
  app.setErrorHandler((error: Error & { statusCode?: number }, _req, reply) => {
    if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      return reply
        .code(400)
        .send({ error: [issue?.path.join('.'), issue?.message].filter(Boolean).join(' – ') });
    }
    const status =
      error.statusCode && error.statusCode >= 400 && error.statusCode <= 599 ? error.statusCode : 500;
    if (status >= 500 && !(error instanceof ApiError))
      console.error('FastTrack request failed:', error.name);
    const message =
      error instanceof ApiError
        ? error.message
        : status === 413
          ? 'File exceeds upload limit'
          : status === 429
            ? 'Too many requests'
            : status < 500
              ? 'Invalid request'
              : 'Storage request failed';
    return reply.code(status).send({ error: message });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'Route not found' }));
  for (const file of [
    'index.html',
    'app.css',
    'app.js',
    'mark.svg',
    'inter.woff2',
    'plex.woff2',
    'inter-license.txt',
    'plex-license.txt',
    'icons-license.txt',
  ]) {
    const bytes = readFileSync(new URL('./public/' + file, import.meta.url));
    app.get(file === 'index.html' ? '/' : '/' + file, async (_req, reply) => {
      if (file === 'index.html')
        reply.header(
          'Content-Security-Policy',
          "default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self' blob:; media-src 'self' blob:; font-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        );
      else reply.header('Cache-Control', 'public, max-age=0, must-revalidate');
      return reply.type(contentType(file) || 'application/octet-stream').send(bytes);
    });
  }
  const apiSchema = JSON.parse(readFileSync(new URL('./public/openapi.json', import.meta.url), 'utf8'));
  app.get('/openapi.json', async () => ({ ...apiSchema, servers: [{ url: cfg.base }] }));
  app.get('/healthz', async () => ({ status: 'ok' }));
  app.get('/readyz', async (_req, reply) => {
    try {
      await service.storage.ready();
      return { status: 'ready' };
    } catch {
      return reply.code(503).send({ status: 'unavailable' });
    }
  });
  app.post('/v1/launch', async (req) => {
    requireAdmin(cat.auth(getToken(req)));
    return { code: sessions.launch() };
  });
  app.post('/v1/session', { config: { rateLimit: { max: 60, timeWindow: 60000 } } }, async (req) => {
    const supplied = getToken(req);
    if (!sessions.consume(supplied)) requireAdmin(cat.auth(supplied));
    return { token: sessions.login() };
  });
  app.delete('/v1/session', async (req, reply) => {
    sessions.logout(getToken(req));
    return reply.code(204).send();
  });
  app.get('/v1/me', { config: { rateLimit: { max: 120, timeWindow: 60000 } } }, async (req) => {
    const p = user(req);
    return {
      ...p,
      origin: cfg.base,
      storage: cfg.storage,
      maxBytes: cfg.limit,
      linkTTL: cfg.linkTTL,
      publicTTL: cfg.publicTTL,
      ...(p.admin ? { used: cat.bytes(), quota: cfg.quota, bucket: cfg.s3?.bucket } : {}),
    };
  });
  app.get('/v1/activity', async (req) => {
    admin(req);
    return cat.activity();
  });
  app.get('/v1/keys', async (req) => {
    admin(req);
    return cat.keys();
  });
  app.post('/v1/keys', async (req, reply) => {
    admin(req);
    const b = z
      .object({
        name: z.string().trim().min(1).max(60),
        prefix: prefix.default(''),
        scopes: z.array(z.enum(permissions)).min(1).max(4),
        expiresIn: z.number().int().min(60).max(31536000).optional(),
      })
      .strict()
      .parse(req.body);
    return reply.code(201).send(cat.issue(b.name, b.prefix, [...new Set(b.scopes)], b.expiresIn));
  });
  app.delete('/v1/keys/:id', async (req, reply) => {
    admin(req);
    cat.revoke(objectId(req));
    return reply.code(204).send();
  });
  app.get('/v1/objects', async (req) => service.list(user(req), req.query));
  app.get('/v1/objects/:id', async (req) => {
    const p = user(req),
      f = cat.get(objectId(req));
    check(p, 'read', f.key);
    return service.describe(f);
  });
  app.post('/v1/objects/:id/links', async (req) => {
    const p = user(req);
    const q = z
      .object({ expiresIn: ttl.default(cfg.linkTTL), download: z.boolean().default(false) })
      .strict()
      .parse(req.body ?? {});
    return service.link(p, objectId(req), q.expiresIn, q.download);
  });
  app.patch('/v1/objects/:id', async (req) => {
    const p = user(req);
    const body = z
      .union([z.object({ visibility }).strict(), z.object({ revokeLinks: z.literal(true) }).strict()])
      .parse(req.body);
    return service.describe(
      cat.change(p, objectId(req), 'visibility' in body ? body.visibility : undefined),
    );
  });
  app.delete('/v1/objects/:id', async (req, reply) => {
    await service.delete(user(req), objectId(req));
    return reply.code(204).send();
  });
  app.post('/v1/upload', async (req, reply) => {
    const p = user(req);
    const q = z
      .object({ key: z.string().optional(), visibility: visibility.default('private') })
      .strict()
      .parse(req.query);
    const file = await req.file();
    if (!file || file.fieldname !== 'file')
      throw new ApiError(400, 'Submit a multipart file field named file');
    const filename = nameOf(file.filename.replaceAll('\\', '/')) || 'file';
    const u = uploadSchema.parse({
      key: q.key ?? p.prefix + randomUUID() + '/' + filename,
      visibility: q.visibility,
    });
    const receipt = await service.upload(p, u, file.file);
    return reply.code(201).send(receipt);
  });
  app.post('/v1/uploads', async (req, reply) => {
    const p = user(req);
    const { expiresIn, maxBytes, ...u } = uploadSchema
      .extend({ expiresIn: ttl.default(900), maxBytes: z.number().int().positive().optional() })
      .parse(req.body);
    return reply.code(201).send(service.signPut(p, u, expiresIn, maxBytes));
  });
  app.options('/put/:id', async (_req, reply) =>
    reply
      .header('Access-Control-Allow-Methods', 'PUT, HEAD, OPTIONS')
      .header('Access-Control-Allow-Headers', 'Content-Type, Content-Range')
      .header('Access-Control-Max-Age', '600')
      .code(204)
      .send(),
  );
  app.head('/put/:id', async (req, reply) => {
    const offset = await service.offset(objectId(req), signature(req));
    return reply.header('Upload-Offset', String(offset)).code(204).send();
  });
  await app.register(async (raw) => {
    raw.removeAllContentTypeParsers();
    raw.addContentTypeParser('*', (_req, body, done) => done(null, body));
    raw.put('/put/:id', async (req, reply) => {
      const result = await service.put(
        objectId(req),
        signature(req),
        (req.body ?? req.raw) as Readable,
        req.headers['content-range'],
        req.headers['content-length'],
      );
      return reply.code('offset' in result ? 202 : 201).send(result);
    });
  });
  const deliver = async (req: FastifyRequest, reply: FastifyReply) => {
    const { id, name } = params.extend({ name: z.string() }).parse(req.params);
    const f = cat.get(id);
    if (name !== nameOf(f.key)) throw new ApiError(404, 'Object not found');
    const { isPublic, download } = service.verify(f, req.query as Record<string, unknown>);
    const etag = '"' + f.sha256 + '"';
    const inline =
      /^(image\/(png|jpeg|gif|webp|avif|bmp|x-icon)|audio\/[\w+.-]+|video\/[\w+.-]+|font\/[\w+.-]+|text\/(plain|css|javascript)|application\/(json|javascript|wasm))$/.test(
        f.type,
      );
    const disposition = download || !inline ? 'attachment' : 'inline';
    const fallback = name.replace(/[^a-zA-Z0-9 ._-]/g, '_');
    const encoded = encodeURIComponent(name).replace(
      /['()*]/g,
      (c) => '%' + c.charCodeAt(0).toString(16),
    );
    reply.headers({
      'Cache-Control':
        isPublic && cfg.publicTTL > 0
          ? 'public, max-age=' + cfg.publicTTL + ', must-revalidate, no-transform'
          : 'private, no-store, no-transform',
      'Accept-Ranges': 'bytes',
      ETag: etag,
      'Last-Modified': new Date(f.created * 1000).toUTCString(),
      'Content-Disposition': disposition + '; filename="' + fallback + "\"; filename*=UTF-8''" + encoded,
    });
    const tags = req.headers['if-none-match']?.split(',').map((s) => s.trim().replace(/^W\//, ''));
    if (tags?.includes('*') || tags?.includes(etag)) return reply.code(304).send();
    const requested = req.headers.range;
    let span;
    if (requested && (!req.headers['if-range'] || req.headers['if-range'] === etag)) {
      span = byteRange(requested, f.size);
      if (!span)
        return reply
          .code(416)
          .header('Cache-Control', 'no-store')
          .header('Content-Range', 'bytes */' + f.size)
          .send();
      reply.code(206).header('Content-Range', 'bytes ' + span.start + '-' + span.end + '/' + f.size);
    }
    reply.type(f.type).header('Content-Length', span ? span.end - span.start + 1 : f.size);
    if (req.method === 'HEAD' || !f.size) return reply.send();
    return reply.send(await service.storage.open(f, span));
  };
  app.head('/f/:id/:name', deliver);
  app.get('/f/:id/:name', { exposeHeadRoute: false }, deliver);
  app.post('/mcp', { config: { rateLimit: { max: 600, timeWindow: 60000 } } }, async (req, reply) => {
    const p = user(req);
    if (p.admin) throw new ApiError(403, 'Use a scoped access key for MCP');
    const mcp = makeTools(service, p);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await mcp.connect(transport);
    reply.hijack();
    reply.raw.setHeader('Cache-Control', 'private, no-store');
    reply.raw.once('close', () => {
      void mcp.close();
    });
    await transport.handleRequest(req.raw, reply.raw, req.body);
  });
  app.route({
    method: ['GET', 'DELETE'],
    url: '/mcp',
    handler: async (_req, reply) =>
      reply.header('Allow', 'POST').code(405).send({ error: 'Use POST for stateless MCP' }),
  });
  return app;
}
