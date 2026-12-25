import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Opt-in only against the temporary Compose stack created by CI.
test(
  'Compose office worker converts RTF, keeps originals and honors revocation',
  {
    skip: process.env.FT_TEST_PREVIEW !== '1',
    timeout: 90000,
  },
  async () => {
    const { FT_ORIGIN: origin, FT_ADMIN_TOKEN: token } = process.env;
    assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    const api = (path, options = {}) =>
      fetch(origin + '/v1/' + path, {
        ...options,
        redirect: 'error',
        headers: { ...options.headers, Authorization: 'Bearer ' + token },
      });
    const sample = '{\\rtf1\\ansi\\deff0 FastTrack preview test.}';
    const filename = randomUUID() + '.rtf';
    const form = new FormData();
    form.append('file', new Blob([sample]), filename);
    const sent = await api('upload', { method: 'POST', body: form });
    assert.equal(sent.status, 201);
    const file = await sent.json();
    assert.ok(file.key.endsWith('/' + filename));
    const path = 'objects/' + file.id;
    try {
      assert.equal(file.preview, 'office');
      assert.equal(new URL(file.previewUrl).origin, origin);
      const reader = await fetch(file.previewUrl);
      assert.equal(reader.status, 200);
      const pdfURL = file.previewUrl.replace('/view/', '/render/');
      const page = await fetch(pdfURL);
      assert.equal(page.status, 200);
      assert.equal(
        Buffer.from(await page.arrayBuffer())
          .subarray(0, 5)
          .toString(),
        '%PDF-',
      );
      assert.equal(await (await fetch(file.downloadUrl)).text(), sample);
      const update = await api(path, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revokeLinks: true }),
      });
      assert.equal(update.status, 200);
      assert.equal((await fetch(pdfURL)).status, 403);
    } finally {
      assert.equal((await api(path, { method: 'DELETE' })).status, 204);
    }
  },
);
