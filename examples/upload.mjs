// Run with Node.js 24+. Does not require npm dependencies.
import { open } from 'node:fs/promises';
import { basename } from 'node:path';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { setTimeout as pause } from 'node:timers/promises';
const { values, positionals } = parseArgs({
  options: { public: { type: 'boolean' }, key: { type: 'string' } },
  allowPositionals: true,
});
const [path] = positionals;
if (!path || positionals.length !== 1)
  throw Error('Usage: node examples/upload.mjs FILE [--key agents/file] [--public]');
const token = process.env.FASTTRACK_TOKEN;
const base = new URL(process.env.FASTTRACK_URL || 'http://127.0.0.1:8787');
if (!token) throw Error('Set FASTTRACK_TOKEN to a scoped FastTrack key');
if (
  base.protocol !== 'https:' &&
  !(base.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname))
)
  throw Error('Use HTTPS or a loopback URL');
async function api(route, body) {
  const res = await fetch(new URL('/v1/' + route, base), {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error || 'FastTrack returned ' + res.status);
  return data;
}
const file = await open(path, 'r');
try {
  const info = await file.stat();
  if (!info.isFile()) throw Error('Choose a regular file');
  const key = values.key ?? (await api('me')).prefix + basename(path);
  const ticket = await api('uploads', {
    key,
    visibility: values.public ? 'public' : 'private',
    maxBytes: Math.max(1, info.size),
    expiresIn: 3600,
  });
  if (new URL(ticket.url).origin !== base.origin)
    throw Error('Check FT_ORIGIN. The returned upload URL points to a different origin.');
  const sum = createHash('sha256');
  const chunked = info.size > ticket.chunkBytes;
  let start = 0,
    receipt;
  do {
    const n = Math.min(ticket.chunkBytes, info.size - start);
    const body = Buffer.alloc(n);
    const { bytesRead } = await file.read(body, 0, n, start);
    if (bytesRead !== n) throw Error('File changed during upload');
    sum.update(body);
    const headers = { 'Content-Type': 'application/octet-stream' };
    if (chunked) headers['Content-Range'] = 'bytes ' + start + '-' + (start + n - 1) + '/' + info.size;
    for (let retry = 0; ; retry++) {
      const res = await fetch(ticket.url, { method: 'PUT', redirect: 'error', headers, body }).catch(
        () => null,
      );
      if (res?.ok) {
        receipt = await res.json();
        break;
      }
      if (!chunked || retry >= 3 || (res && res.status < 500 && res.status !== 409))
        throw Error(
          (await res?.json().catch(() => null))?.error ||
            'Upload failed. Check the object list before retrying.',
        );
      await pause(500 * 2 ** retry);
      const status = await fetch(ticket.url, { method: 'HEAD', redirect: 'error' });
      if (!status.ok)
        throw Error('Upload link consumed or expired. Check the object list before retrying.');
      const offset = Number(status.headers.get('upload-offset'));
      if (offset === start + n && offset < info.size) break;
      if (offset !== start) throw Error('Unexpected upload offset');
    }
    start += n;
  } while (start < info.size);
  if (receipt.sha256 !== sum.digest('hex')) throw Error('The returned digest does not match the input');
  process.stdout.write(JSON.stringify(receipt, null, 2) + '\n');
} finally {
  await file.close();
}
