import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config } from '../dist/config.js';
import { build } from '../dist/http.js';
import { createServer } from 'node:net';
import { once } from 'node:events';
import assert from 'node:assert/strict';

const secret = () => randomBytes(32).toString('hex');
export async function setup(t, extra = {}) {
  const data = await mkdtemp(join(tmpdir(), 'fasttrack-'));
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  const admin = secret();
  const cfg = config({
    FT_PORT: String(port),
    FT_DATA: data,
    FT_ADMIN_TOKEN: admin,
    FT_SIGNING_KEY: secret(),
    FT_MAX_BYTES: '33554432',
    ...extra,
  });
  let app;
  const stop = async () => {
    const closing = app.close();
    app.server.closeAllConnections();
    await closing;
  };
  const restart = async () => {
    if (app) await stop();
    app = await build(cfg);
    await app.listen({ host: cfg.host, port });
  };
  await restart();
  t.after(async () => {
    await stop();
    await rm(data, { recursive: true, force: true });
  });
  const call = async (path, method = 'GET', body, token = admin, expected = 200) => {
    const form = body instanceof FormData;
    const r = await fetch(cfg.base + path, {
      method,
      body: form ? body : JSON.stringify(body),
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body && !form ? { 'Content-Type': 'application/json' } : {}),
      },
    });
    const result = r.status === 204 ? null : await r.json();
    assert.equal(r.status, expected, method + ' ' + path + ' ' + result?.error);
    return result;
  };
  const createKey = async (scopes, prefix = 'agents/') =>
    call('/v1/keys', 'POST', { name: 'Test', prefix, scopes }, admin, 201);
  const put = async (key, value, visibility = 'private', token = admin) => {
    const ticket = await call('/v1/uploads', 'POST', { key, visibility }, token, 201);
    const r = await fetch(ticket.url, { method: 'PUT', body: value });
    const result = await r.json();
    assert.equal(r.status, 201, result.error);
    return result;
  };
  return { call, createKey, put, admin, restart, base: cfg.base, cfg };
}
