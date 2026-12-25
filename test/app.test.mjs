import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { setup } from './helpers.mjs';
import { setTimeout as delay } from 'node:timers/promises';

test('private files, ranges, ETag, expiry, persistent catalog and deletion', async (t) => {
  const { base, call, put, restart } = await setup(t);
  const bytes = randomBytes(65000);
  const obj = await put("測試/a + #100% '?.bin", bytes);
  assert.equal(obj.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(obj.publicUrl, null);
  assert.equal((await fetch(obj.url.split('?')[0])).status, 403);
  assert.equal((await fetch(obj.url + 'x')).status, 403);
  assert.equal((await fetch(obj.url.replace('inline', 'download'))).status, 403);
  const head = await fetch(obj.url, { method: 'HEAD' });
  assert.equal(head.headers.get('content-length'), String(bytes.length));
  assert.match(head.headers.get('cache-control'), /no-store/);
  assert.equal(head.headers.get('etag'), '"' + obj.sha256 + '"');
  assert.equal(
    (await fetch(obj.url, { headers: { 'if-none-match': head.headers.get('etag') } })).status,
    304,
  );
  for (const [range, expect] of [
    ['bytes=10-20', bytes.subarray(10, 21)],
    ['bytes=-3', bytes.subarray(-3)],
    ['bytes=64999-', bytes.subarray(-1)],
  ]) {
    const r = await fetch(obj.url, { headers: { range } });
    assert.equal(r.status, 206);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), expect);
  }
  const bad = await fetch(obj.url, { headers: { range: 'bytes=999999-' } });
  assert.equal(bad.status, 416);
  assert.equal(bad.headers.get('content-range'), 'bytes */65000');
  await restart();
  assert.deepEqual(Buffer.from(await (await fetch(obj.url)).arrayBuffer()), bytes);
  const link = await call('/v1/objects/' + obj.id + '/links', 'POST', { expiresIn: 1, download: true });
  assert.equal((await fetch(link.url)).status, 200);
  await delay(1100);
  assert.equal((await fetch(link.url)).status, 403);
  await call('/v1/objects/' + obj.id, 'PATCH', { revokeLinks: true });
  assert.equal((await fetch(obj.url)).status, 403);
  const pub = await call('/v1/objects/' + obj.id, 'PATCH', { visibility: 'public' });
  assert.ok(pub.publicUrl.startsWith(base + '/f/'));
  assert.match((await fetch(pub.publicUrl)).headers.get('cache-control'), /public, max-age=300/);
  await call('/v1/objects/' + obj.id, 'PATCH', { visibility: 'private' });
  assert.equal((await fetch(pub.publicUrl)).status, 403);
  await call('/v1/objects/' + obj.id, 'DELETE', undefined, undefined, 204);
  assert.equal((await fetch(obj.url)).status, 404);
});
test('prefix and scope enforcement, token revocation, one-time URL, immutable key', async (t) => {
  const { call, createKey, put } = await setup(t);
  await call('/v1/objects', 'GET', undefined, null, 401);
  const a = await createKey(['read', 'write']);
  await call('/v1/uploads', 'POST', { key: 'elsewhere/x' }, a.token, 403);
  await call('/v1/uploads', 'POST', { key: 'agents/x', visibility: 'public' }, a.token, 403);
  await call('/v1/keys', 'GET', undefined, a.token, 403);
  for (const key of ['agents/../x', '/wrong', 'agents/./ok', 'agents/', 'a\\file', 'a\0b', 'a//b']) {
    await call('/v1/uploads', 'POST', { key }, a.token, 400);
  }
  const other = await put('other/x', 'hello');
  await call('/v1/objects/' + other.id + '/links', 'POST', {}, a.token, 403);
  await call('/v1/objects?prefix=other%2F', 'GET', undefined, a.token, 403);
  const ticket = await call('/v1/uploads', 'POST', { key: 'agents/x' }, a.token, 201);
  assert.equal((await fetch(ticket.url + 'z', { method: 'PUT', body: 'hi' })).status, 403);
  assert.equal((await fetch(ticket.url, { method: 'PUT', body: 'hi' })).status, 201);
  assert.equal((await fetch(ticket.url, { method: 'PUT', body: 'no' })).status, 403);
  const list = await call('/v1/objects', 'GET', undefined, a.token);
  assert.equal(list.total, 1);
  assert.equal(list.items[0].key, 'agents/x');
  await call('/v1/objects/' + list.items[0].id, 'DELETE', undefined, a.token, 403);
  const dup = await call('/v1/uploads', 'POST', { key: 'agents/x' }, a.token, 201);
  assert.equal((await fetch(dup.url, { method: 'PUT', body: 'abc' })).status, 409);
  const pending = await call('/v1/uploads', 'POST', { key: 'agents/y' }, a.token, 201);
  assert.ok(!JSON.stringify(await call('/v1/keys')).includes(a.token));
  await call('/v1/keys/' + a.id, 'DELETE', undefined, undefined, 204);
  await call('/v1/objects', 'GET', undefined, a.token, 401);
  assert.equal((await fetch(pending.url, { method: 'PUT', body: 'hi' })).status, 403);
});
test('ShareX multipart, public screenshots, active file types and binary zero bytes', async (t) => {
  const { createKey, call, put } = await setup(t);
  const a = await createKey(['write', 'publish'], 'sharex/');
  const form = new FormData();
  form.append('file', new Blob(['screenshot']), 'preview.png');
  const r = await call('/v1/upload?visibility=public', 'POST', form, a.token, 201);
  assert.match(r.key, /^sharex\/.*\/preview.png$/);
  assert.equal(r.url, r.publicUrl);
  assert.equal(await (await fetch(r.url)).text(), 'screenshot');
  await call('/v1/objects', 'GET', undefined, a.token, 403);
  const html = await put('index.html', '<b>Hello</b>', 'public');
  const res = await fetch(html.url);
  assert.match(res.headers.get('content-disposition'), /^attachment/);
  assert.match(res.headers.get('content-security-policy'), /sandbox/);
  const empty = await put('zero', new Uint8Array());
  assert.equal((await (await fetch(empty.url)).arrayBuffer()).byteLength, 0);
});
test('resumable chunked uploads, offsets and CORS', async (t) => {
  const { call } = await setup(t, { FT_CORS_ORIGINS: 'https://app.example' });
  const { url } = await call('/v1/uploads', 'POST', { key: 'hello.txt' }, undefined, 201);
  const allowed = await fetch(url, { method: 'OPTIONS', headers: { origin: 'https://app.example' } });
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://app.example');
  const put = (start, bytes, total = 6) =>
    fetch(url, {
      method: 'PUT',
      body: bytes,
      headers: { 'content-range': 'bytes ' + start + '-' + (start + bytes.length - 1) + '/' + total },
    });
  assert.equal((await put(0, 'abc')).status, 202);
  assert.equal((await fetch(url, { method: 'HEAD' })).headers.get('upload-offset'), '3');
  assert.equal((await put(0, 'abc')).status, 409);
  assert.equal((await put(3, 'def', 7)).status, 409);
  const r = await put(3, 'def');
  assert.equal(r.status, 201);
  assert.equal(await (await fetch((await r.json()).url)).text(), 'abcdef');
  assert.equal((await put(0, 'abc')).status, 403);
});
test('upload caps, quota and cleanup on oversized upload', async (t) => {
  const { call, put } = await setup(t, { FT_MAX_BYTES: '10', FT_QUOTA_BYTES: '12' });
  const form = new FormData();
  form.append('file', new Blob(['01234567890']), 'large.dat');
  await call('/v1/upload', 'POST', form, undefined, 413);
  assert.equal((await call('/v1/objects')).total, 0);
  await put('first', '1234567890');
  const { url } = await call('/v1/uploads', 'POST', { key: 'second' }, undefined, 201);
  assert.equal((await fetch(url, { method: 'PUT', body: '234' })).status, 507);
  await put('second', '12');
  assert.equal((await call('/v1/me')).used, 12);
});
test('one-use SSH sign-in, short-lived console sessions and logout', async (t) => {
  const { call, createKey, restart } = await setup(t);
  const { token: scoped } = await createKey(['write']);
  await call('/v1/launch', 'POST', undefined, scoped, 403);
  await call('/v1/session', 'POST', undefined, scoped, 403);
  const { code } = await call('/v1/launch', 'POST');
  const { token } = await call('/v1/session', 'POST', undefined, code);
  assert.equal((await call('/v1/me', 'GET', undefined, token)).admin, true);
  await call('/v1/session', 'POST', undefined, code, 401);
  await call('/v1/launch', 'POST', undefined, token, 401);
  await call('/v1/session', 'DELETE', undefined, token, 204);
  await call('/v1/me', 'GET', undefined, token, 401);
  const { token: fresh } = await call('/v1/session', 'POST');
  await restart();
  await call('/v1/me', 'GET', undefined, fresh, 401);
});
test('OpenAPI advertises the configured origin and uses bearer auth only for management', async (t) => {
  const { base, admin } = await setup(t);
  const res = await fetch(base + '/openapi.json');
  const spec = await res.json();
  assert.equal(spec.servers[0].url, base);
  assert.ok(spec.paths['/v1/uploads'].post);
  assert.deepEqual(spec.paths['/put/{id}'].put.security, []);
  assert.ok(!JSON.stringify(spec).includes(admin));
});
