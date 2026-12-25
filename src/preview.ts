import { extname } from 'node:path';
import { request, type IncomingMessage } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { ApiError, type FileObject } from './core.js';
import type { Storage } from './storage.js';

const MiB = 1024 ** 2;
const office = new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf']);
const text = new Set(['txt', 'md', 'markdown', 'json', 'csv', 'tsv', 'log']);
const ext = (f: FileObject) => extname(f.key).slice(1).toLowerCase();
export function previewKind(f: FileObject, socket?: string) {
  const suffix = ext(f);
  if (suffix === 'pdf') return 'pdf';
  if (socket && office.has(suffix) && f.size <= 32 * MiB) return 'office';
  if (text.has(suffix) && f.size <= 4 * MiB) return 'text';
  return null;
}

// Each incoming viewer request has to pass the object's current access checks.
// The worker has no storage credentials, network, original filename or URL.
async function convert(storage: Storage, socketPath: string, f: FileObject) {
  const signal = AbortSignal.timeout(75000);
  const input = await storage.open(f);
  try {
    const req = request({
      socketPath,
      method: 'POST',
      path: '/convert/' + ext(f),
      headers: { 'Content-Length': f.size, 'Content-Type': 'application/octet-stream' },
      agent: false,
      signal,
    });
    const incoming = new Promise<IncomingMessage>((resolve, reject) => {
      req.once('response', resolve);
      req.once('error', reject);
    });
    const [res] = await Promise.all([incoming, pipeline(input, req, { signal })]);
    const length = Number(res.headers['content-length']);
    if (
      res.statusCode !== 200 ||
      res.headers['content-type'] !== 'application/pdf' ||
      !Number.isSafeInteger(length) ||
      length < 5 ||
      length > 64 * MiB
    ) {
      res.destroy();
      throw new ApiError(422, 'This document could not be converted. Download the original instead.');
    }
    const data = Buffer.alloc(length);
    let offset = 0;
    for await (const bytes of res) {
      if (offset + bytes.length > length) throw new Error('Invalid response size');
      data.set(bytes, offset);
      offset += bytes.length;
    }
    if (offset !== length || data.toString('ascii', 0, 5) !== '%PDF-')
      throw new Error('Invalid preview');
    return data;
  } catch (error) {
    input.destroy();
    if (error instanceof ApiError) throw error;
    throw new ApiError(503, 'The preview worker is unavailable. Try again or download the original.');
  }
}

type Cached = { data: Buffer; timer: NodeJS.Timeout };
export class OfficePreviews {
  private cache = new Map<string, Cached>();
  private pending = new Map<string, Promise<Buffer>>();
  private size = 0;
  private closed = false;

  remove(id: string) {
    const saved = this.cache.get(id);
    if (saved) {
      clearTimeout(saved.timer);
      this.size -= saved.data.length;
      this.cache.delete(id);
    }
    this.pending.delete(id);
  }
  close() {
    this.closed = true;
    for (const id of this.cache.keys()) this.remove(id);
  }
  async pdf(storage: Storage, socket: string, f: FileObject) {
    const id = f.id;
    const saved = this.cache.get(id);
    if (saved) return saved.data;
    const existing = this.pending.get(id);
    if (existing) return existing;
    if (this.pending.size >= 3) throw new ApiError(503, 'Preview service is busy. Try again shortly.');
    const job = convert(storage, socket, f);
    this.pending.set(id, job);
    try {
      const data = await job;
      if (this.closed || this.pending.get(id) !== job) return data;
      while (this.size + data.length > 96 * MiB || this.cache.size >= 64)
        this.remove(this.cache.keys().next().value!);
      this.size += data.length;
      const timer = setTimeout(() => this.remove(id), 5 * 60 * 1000).unref();
      this.cache.set(id, { data, timer });
      return data;
    } finally {
      if (this.pending.get(id) === job) this.pending.delete(id);
    }
  }
}
