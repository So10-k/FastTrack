import { createHmac } from 'node:crypto';
import { Readable } from 'node:stream';
import { createReadStream, createWriteStream, mkdirSync } from 'node:fs';
import { readdir, rm, stat, truncate } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { Catalog } from './catalog.js';
import { Storage } from './storage.js';
import { OfficePreviews, previewKind } from './preview.js';
import { ApiError, check, checkUpload, matches, nameOf, now, visibility } from './core.js';
import type { Principal, Upload, FileObject } from './core.js';
import type { Config } from './config.js';

export const listSchema = z
  .object({
    prefix: z.string().max(512).optional(),
    search: z.string().max(120).optional(),
    visibility: visibility.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
    sort: z.enum(['newest', 'name', 'size']).default('newest'),
  })
  .strict();
export const CHUNK = 16 * 1024 ** 2;
export class Service {
  catalog: Catalog;
  storage: Storage;
  previews = new OfficePreviews();
  cfg: Config;
  private uploads = 0;
  private busy = new Set<string>();
  private staging: string;
  private timer?: NodeJS.Timeout;
  constructor(cfg: Config) {
    this.cfg = cfg;
    this.catalog = new Catalog(cfg);
    this.storage = new Storage(cfg);
    this.staging = join(cfg.path, 'staging');
    mkdirSync(this.staging, { recursive: true, mode: 0o700 });
  }
  async start() {
    await this.storage.ready();
    // Only one FastTrack process may own a catalog. Uncommitted bytes are never visible.
    for (const item of this.catalog.incomplete()) {
      await this.storage.remove(item);
      this.catalog.forget(item.id);
    }
    await this.sweep();
    this.timer = setInterval(
      () => this.sweep().catch(() => console.error('Could not clean expired uploads')),
      60000,
    ).unref();
  }
  private async sweep() {
    this.catalog.purgeTickets();
    for (const id of await readdir(this.staging)) {
      if (!z.string().uuid().safeParse(id).success || this.busy.has(id)) continue;
      if (!this.catalog.db.prepare('SELECT 1 FROM tickets WHERE id=?').get(id))
        await rm(join(this.staging, id), { force: true });
    }
  }
  close() {
    clearInterval(this.timer);
    this.previews.close();
    this.storage.close();
    this.catalog.close();
  }
  fileURL(f: FileObject, route: 'f' | 'view' | 'download' = 'f') {
    return this.cfg.base + '/' + route + '/' + f.id + '/' + encodeURIComponent(nameOf(f.key));
  }
  private links(f: FileObject, query = '', download = false) {
    const url = this.fileURL(f) + query;
    const previewUrl =
      !download && previewKind(f, this.cfg.officeSocket) ? this.fileURL(f, 'view') + query : null;
    const downloadUrl = download ? url : this.fileURL(f, 'download') + query;
    return { url, previewUrl, downloadUrl, shareUrl: previewUrl ?? url };
  }
  describe(f: FileObject) {
    const { revision, storageKey, ...meta } = f;
    const preview = previewKind(f, this.cfg.officeSocket);
    return {
      ...meta,
      ...(this.cfg.s3 ? { storageKey } : {}),
      preview,
      publicUrl: f.visibility === 'public' ? this.fileURL(f) : null,
      publicPreviewUrl: f.visibility === 'public' && preview ? this.fileURL(f, 'view') : null,
    };
  }
  list(p: Principal, query: unknown) {
    const result = this.catalog.list(p, listSchema.parse(query));
    return { ...result, items: result.items.map((f) => this.describe(f)) };
  }
  private mac(parts: (string | number)[]) {
    return createHmac('sha256', this.cfg.signing)
      .update(JSON.stringify(['ft1', this.cfg.base, ...parts]))
      .digest('base64url');
  }
  private signed(f: FileObject, ttl: number, download = false) {
    const expires = now() + ttl;
    const mode = download ? 'download' : 'inline';
    const sig = this.mac(['get', f.id, f.revision, expires, mode]);
    return {
      ...this.links(f, '?' + new URLSearchParams({ expires: String(expires), mode, sig }), download),
      expires,
    };
  }
  link(p: Principal, id: string, ttl: number, download = false) {
    const f = this.catalog.get(id);
    check(p, 'read', f.key);
    this.catalog.log(p, 'Signed download', f.key);
    return this.signed(f, ttl, download);
  }
  verify(f: FileObject, q: Record<string, unknown>) {
    if (f.visibility === 'public' && !Object.keys(q).length) return { isPublic: true, download: false };
    const { expires, mode, sig } = q;
    if (
      typeof expires !== 'string' ||
      !/^\d{1,12}$/.test(expires) ||
      Number(expires) <= now() ||
      (mode !== 'download' && mode !== 'inline') ||
      typeof sig !== 'string' ||
      !matches(sig, this.mac(['get', f.id, f.revision, Number(expires), mode]))
    )
      throw new ApiError(403, 'A valid, unexpired link is required');
    return { isPublic: false, download: mode === 'download' };
  }
  signPut(p: Principal, u: Upload, ttl: number, maxBytes = this.cfg.limit) {
    checkUpload(p, u);
    if (maxBytes > this.cfg.limit) throw new ApiError(413, 'File exceeds upload limit');
    const { id, expires } = this.catalog.ticket(p, u, ttl, maxBytes);
    return {
      method: 'PUT',
      url: this.cfg.base + '/put/' + id + '?sig=' + this.mac(['put', id, expires]),
      expires,
      maxBytes,
      chunkBytes: CHUNK,
    };
  }
  private checkedTicket(id: string, sig: unknown) {
    const t = this.catalog.getTicket(id);
    if (typeof sig !== 'string' || !matches(sig, this.mac(['put', id, t.expires])))
      throw new ApiError(403, 'Invalid upload link');
    const p = this.catalog.byActor(t.actor);
    checkUpload(p, t);
    return { p, t };
  }
  async offset(id: string, sig: unknown) {
    this.checkedTicket(id, sig);
    return this.stagedBytes(id);
  }
  private async stagedBytes(id: string) {
    try {
      return (await stat(join(this.staging, id))).size;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return 0;
      throw e;
    }
  }
  async put(id: string, sig: unknown, body: Readable, range?: string, length?: string) {
    const { p, t } = this.checkedTicket(id, sig);
    if (this.busy.has(id)) throw new ApiError(409, 'Upload in progress');
    this.busy.add(id);
    try {
      if (!range) {
        if (Number(length) > t.maxBytes) throw new ApiError(413, 'File exceeds upload limit');
        this.catalog.consumeTicket(id);
        return await this.upload(p, t, body, t.maxBytes);
      }
      const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
      if (!m) throw new ApiError(400, 'Invalid Content-Range');
      const start = Number(m[1]),
        end = Number(m[2]),
        total = Number(m[3]);
      if (total > t.maxBytes) throw new ApiError(413, 'File exceeds upload limit');
      if (start > end || end >= total || end - start + 1 !== Number(length) || Number(length) > CHUNK)
        throw new ApiError(400, 'Invalid chunk size or range');
      if (this.uploads >= this.cfg.concurrency) throw new ApiError(503, 'Too many active uploads');
      this.uploads++;
      const path = join(this.staging, id);
      try {
        if (start !== (await this.stagedBytes(id)))
          throw new ApiError(409, 'Incorrect offset. HEAD the upload URL to resume.');
        // Cap abandoned uploads as well as concurrent requests.
        this.catalog.claimSpace(t.id, total, this.cfg.stagingLimit);
        try {
          await pipeline(body, createWriteStream(path, { flags: 'a', mode: 0o600 }));
          if ((await this.stagedBytes(id)) !== end + 1) throw new ApiError(400, 'Incomplete chunk');
        } catch (e) {
          await truncate(path, start).catch(() => {});
          throw e;
        }
      } finally {
        this.uploads--;
      }
      if (end + 1 < total) return { offset: end + 1, complete: false };
      this.catalog.consumeTicket(id);
      try {
        return await this.upload(p, t, createReadStream(path), t.maxBytes);
      } finally {
        await rm(path, { force: true });
      }
    } finally {
      this.busy.delete(id);
    }
  }
  async upload(p: Principal, u: Upload, input: Readable, limit = this.cfg.limit) {
    checkUpload(p, u);
    if (this.uploads >= this.cfg.concurrency) throw new ApiError(503, 'Too many active uploads');
    if (this.catalog.bytes() >= this.cfg.quota) throw new ApiError(507, 'Storage quota reached');
    const obj = this.catalog.reserve(u);
    this.uploads++;
    try {
      const { size, sha256 } = await this.storage.put(obj, input, limit);
      if (this.catalog.bytes() + size > this.cfg.quota) throw new ApiError(507, 'Storage quota reached');
      const f = this.catalog.finish(p, obj.id, size, sha256);
      const receipt =
        f.visibility === 'public'
          ? { ...this.links(f), expires: null }
          : this.signed(f, this.cfg.linkTTL);
      return { ...this.describe(f), ...receipt };
    } catch (e) {
      try {
        await this.storage.remove(obj);
        this.catalog.forget(obj.id);
      } catch {
        console.error('Pending cleanup for object', obj.id);
      }
      throw e;
    } finally {
      this.uploads--;
    }
  }
  async delete(p: Principal, id: string) {
    const f = this.catalog.get(id);
    check(p, 'delete', f.key);
    this.catalog.mark(id, 'removing');
    this.previews.remove(id);
    await this.storage.remove(f);
    this.catalog.forget(id);
    this.catalog.log(p, 'Deleted', f.key);
    return { deleted: id };
  }
}
