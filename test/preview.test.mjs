import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { previewKind } from '../dist/preview.js';
import { setup } from './helpers.mjs';

const browser = { headers: { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }, redirect: 'manual' };
const rendition = (obj) => obj.previewUrl.replace('/view/', '/render/');
const bytes = async (response) => Buffer.from(await response.arrayBuffer());

test('PDF links, browser navigation, raw range reads and forced downloads', async (t) => {
  const { put, call, base } = await setup(t);
  const value = Buffer.from('%PDF-1.7\nFastTrack.\n%%EOF');
  const obj = await put('reports/Plan 100% #1 (完).PDF', value);
  assert.equal(obj.preview, 'pdf');
  assert.equal(obj.shareUrl, obj.previewUrl);
  assert.equal(obj.publicPreviewUrl, null);
  assert.equal(obj.publicUrl, null);
  assert.equal(new URL(obj.previewUrl).search, new URL(obj.url).search);
  const opened = await fetch(obj.url, browser);
  assert.equal(opened.status, 302);
  assert.equal(opened.headers.get('location'), obj.previewUrl);
  assert.match(opened.headers.get('cache-control'), /no-store/);
  const reader = await fetch(obj.previewUrl);
  assert.equal(reader.status, 200);
  assert.match(reader.headers.get('content-type'), /^text\/html/);
  assert.match(reader.headers.get('cache-control'), /no-store/);
  assert.match(reader.headers.get('content-security-policy'), /connect-src 'self'/);
  assert.equal(reader.headers.get('referrer-policy'), 'no-referrer');
  const html = await reader.text();
  assert.match(html, /data-kind="pdf"/);
  assert.ok(!html.includes('sig='));
  assert.ok(!html.includes('Plan 100%'));
  assert.ok(!html.includes('https://'));
  for (const resource of [
    'viewer.js',
    'viewer.css',
    'pdfjs/pdf.min.mjs',
    'pdfjs/pdf.worker.min.mjs',
    'pdfjs/standard_fonts/FoxitSerif.pfb',
    'pdfjs/wasm/openjpeg.wasm',
  ]) {
    const response = await fetch(base + '/' + resource);
    assert.equal(response.status, 200, resource);
    if (resource.endsWith('mjs')) assert.match(response.headers.get('content-type'), /javascript/);
    await response.arrayBuffer();
  }
  const original = await fetch(obj.url);
  assert.match(original.headers.get('content-disposition'), /^inline/);
  assert.equal(original.headers.get('content-type'), 'application/pdf');
  assert.deepEqual(await bytes(original), value);
  const range = await fetch(obj.url, { headers: { Range: 'bytes=0-4', accept: 'text/html' } });
  assert.equal(range.status, 206);
  assert.equal(await range.text(), '%PDF-');
  const signed = await call('/v1/objects/' + obj.id + '/links', 'POST', { download: true });
  assert.equal(signed.previewUrl, null);
  assert.equal(signed.url, signed.downloadUrl);
  for (const url of [obj.downloadUrl, signed.url]) {
    const response = await fetch(url, browser);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-disposition'), /^attachment/);
    assert.deepEqual(await bytes(response), value);
  }
  await call('/v1/objects/' + obj.id, 'PATCH', { revokeLinks: true });
  for (const url of [obj.url, obj.previewUrl, obj.downloadUrl, signed.url])
    assert.equal((await fetch(url)).status, 403);
  const fresh = await call('/v1/objects/' + obj.id + '/links', 'POST', { expiresIn: 1 });
  assert.equal((await fetch(fresh.previewUrl, { method: 'HEAD' })).status, 200);
  await delay(1120);
  assert.equal((await fetch(fresh.previewUrl)).status, 403);
  assert.equal((await fetch(fresh.downloadUrl)).status, 403);
});

test('public readers keep original CDN semantics and follow visibility and deletion', async (t) => {
  const { put, call } = await setup(t);
  const obj = await put('agenda.pdf', '%PDF-1.4', 'public');
  assert.equal(obj.publicPreviewUrl, obj.previewUrl);
  assert.equal(obj.url, obj.publicUrl);
  const direct = await fetch(obj.publicUrl, browser);
  assert.equal(direct.status, 200);
  assert.match(direct.headers.get('cache-control'), /^public/);
  assert.match(direct.headers.get('content-disposition'), /^inline/);
  const html = await fetch(obj.previewUrl);
  assert.equal(html.status, 200);
  assert.match(html.headers.get('cache-control'), /no-store/);
  const updated = await call('/v1/objects/' + obj.id, 'PATCH', { visibility: 'private' });
  assert.equal(updated.publicPreviewUrl, null);
  assert.equal((await fetch(obj.previewUrl)).status, 403);
  assert.equal((await fetch(obj.downloadUrl)).status, 403);
  await call('/v1/objects/' + obj.id, 'DELETE', undefined, undefined, 204);
  assert.equal((await fetch(obj.previewUrl)).status, 404);
});

test('supported office and text formats, optional worker and size boundaries', async (t) => {
  const { put } = await setup(t);
  const MiB = 1024 ** 2;
  for (const ext of ['doc', 'docx', 'rtf', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp']) {
    const key = 'Docs/REPORT.' + ext.toUpperCase();
    assert.equal(previewKind({ key, size: 32 * MiB }, 'socket'), 'office');
    assert.equal(previewKind({ key, size: 32 * MiB + 1 }, 'socket'), null);
    assert.equal(previewKind({ key, size: 23 }), null);
  }
  for (const ext of ['txt', 'md', 'markdown', 'log', 'json', 'csv', 'tsv']) {
    const key = 'notes.' + ext;
    assert.equal(previewKind({ key, size: 4 * MiB }), 'text');
    assert.equal(previewKind({ key, size: 4 * MiB + 1 }), null);
  }
  const doc = await put('Text with a # symbol.txt', '<i>Show as text</i>');
  assert.match(await (await fetch(doc.previewUrl)).text(), /data-kind="text"/);
  assert.equal(await (await fetch(doc.url)).text(), '<i>Show as text</i>');
  for (const file of ['index.html', 'logo.svg', 'data.zip', 'report.docx']) {
    const obj = await put(file, 'content');
    assert.equal(obj.previewUrl, null);
    assert.equal(obj.shareUrl, obj.url);
    assert.match((await fetch(obj.url)).headers.get('content-disposition'), /^attachment/);
  }
});

async function fakeWorker(t, handler) {
  const dir = await mkdtemp(join(tmpdir(), 'ft-'));
  const path = join(dir, 'p.sock');
  const worker = createServer(async (req, res) => {
    const body = [];
    for await (const buf of req) body.push(buf);
    await handler(req, res, Buffer.concat(body));
  });
  worker.listen(path);
  await once(worker, 'listening');
  t.after(async () => {
    worker.close();
    worker.closeAllConnections();
    await rm(dir, { recursive: true, force: true });
  });
  return setup(t, { FT_OFFICE_SOCKET: path });
}
const sendPDF = (res, body = '%PDF-1.7\npreview') =>
  res
    .writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': Buffer.byteLength(body) })
    .end(body);

test('Office conversion receives just the bytes, shares work, and checks access before using cache', async (t) => {
  let count = 0;
  const { put, call } = await fakeWorker(t, async (req, res, body) => {
    count++;
    assert.equal(req.url, '/convert/docx');
    assert.equal(req.headers.authorization, undefined);
    assert.equal(body.toString(), 'office');
    await delay(40);
    sendPDF(res);
  });
  const obj = await put('keep this label private.docx', 'office');
  assert.equal(obj.preview, 'office');
  assert.equal((await fetch(obj.url, browser)).headers.get('location'), obj.previewUrl);
  const render = rendition(obj);
  assert.equal((await fetch(render.split('?')[0])).status, 403);
  assert.equal((await fetch(obj.previewUrl)).status, 200);
  assert.equal(count, 0);
  for (const res of await Promise.all([fetch(render), fetch(render)])) {
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^application\/pdf/);
    assert.match(res.headers.get('cache-control'), /no-store/);
    assert.equal(await res.text(), '%PDF-1.7\npreview');
  }
  assert.equal((await fetch(render)).status, 200);
  assert.equal(count, 1);
  assert.equal(await (await fetch(obj.downloadUrl)).text(), 'office');
  await call('/v1/objects/' + obj.id, 'PATCH', { revokeLinks: true });
  assert.equal((await fetch(render)).status, 403);
  const renewed = await call('/v1/objects/' + obj.id + '/links', 'POST', {});
  assert.equal((await fetch(rendition(renewed))).status, 200);
  assert.equal(count, 2);
  await call('/v1/objects/' + obj.id, 'DELETE', undefined, undefined, 204);
  assert.equal((await fetch(rendition(renewed))).status, 404);
});

test('a revocation while converting prevents delivery and a worker failure leaves the original intact', async (t) => {
  const started = Promise.withResolvers(),
    done = Promise.withResolvers();
  const { put, call } = await fakeWorker(t, async (req, res, body) => {
    if (body.toString() === 'malformed') {
      res.writeHead(422).end();
      return;
    }
    started.resolve();
    await done.promise;
    sendPDF(res);
  });
  const doc = await put('slides.pptx', 'slides');
  const job = fetch(rendition(doc));
  await started.promise;
  await call('/v1/objects/' + doc.id, 'PATCH', { revokeLinks: true });
  done.resolve();
  assert.equal((await job).status, 403);
  const bad = await put('sheet.xlsx', 'malformed');
  assert.equal((await fetch(rendition(bad))).status, 422);
  assert.equal(await (await fetch(bad.downloadUrl)).text(), 'malformed');
});
