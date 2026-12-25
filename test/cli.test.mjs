import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { setup } from './helpers.mjs';

test('dependency-free uploader with automatic prefix, chunking and integrity check', async (t) => {
  const { cfg, base, createKey } = await setup(t);
  const { token } = await createKey(['read', 'write']);
  const bytes = randomBytes(16 * 1024 ** 2 + 42);
  const path = join(cfg.path, 'demo.dat');
  await writeFile(path, bytes);
  const { stdout } = await promisify(execFile)(process.execPath, ['examples/upload.mjs', path], {
    env: { FASTTRACK_URL: base, FASTTRACK_TOKEN: token },
  });
  const receipt = JSON.parse(stdout);
  assert.equal(receipt.key, 'agents/demo.dat');
  assert.equal(receipt.size, bytes.length);
  assert.ok(bytes.equals(Buffer.from(await (await fetch(receipt.url)).arrayBuffer())));
});
