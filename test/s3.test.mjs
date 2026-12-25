import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { S3Client, HeadObjectCommand } from '@aws-sdk/client-s3';
import { setup } from './helpers.mjs';

test(
  'S3 real backend, multipart bytes, ranges, restart and cleanup',
  { skip: process.env.FT_TEST_S3 !== '1', timeout: 90000 },
  async (t) => {
    const { FT_S3_ENDPOINT, FT_S3_BUCKET, FT_S3_REGION, FT_S3_ACCESS_KEY, FT_S3_SECRET_KEY } =
      process.env;
    const { put, call, cfg, restart } = await setup(t, {
      FT_STORAGE: 's3',
      FT_S3_ENDPOINT,
      FT_S3_BUCKET,
      FT_S3_REGION,
      FT_S3_ACCESS_KEY,
      FT_S3_SECRET_KEY,
    });
    const client = new S3Client({ ...cfg.s3, forcePathStyle: true });
    t.after(() => client.destroy());
    for (const n of [0, 128, 17 * 1024 ** 2 + 23]) {
      const bytes = randomBytes(n);
      const obj = await put('media/a + 日本語 ' + n + '.bin', bytes);
      const cmd = new HeadObjectCommand({ Bucket: FT_S3_BUCKET, Key: obj.storageKey });
      assert.equal((await client.send(cmd)).ContentLength, n);
      await restart();
      const read = await fetch(obj.url);
      assert.equal(read.status, 200);
      assert.ok(bytes.equals(Buffer.from(await read.arrayBuffer())));
      if (n)
        assert.deepEqual(
          Buffer.from(await (await fetch(obj.url, { headers: { Range: 'bytes=7-13' } })).arrayBuffer()),
          bytes.subarray(7, 14),
        );
      await call('/v1/objects/' + obj.id, 'DELETE', undefined, undefined, 204);
      await assert.rejects(client.send(cmd), (e) => e.$metadata.httpStatusCode === 404);
    }
  },
);
