import { createReadStream, createWriteStream, mkdirSync } from 'node:fs';
import { access, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { PassThrough, Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createHash } from 'node:crypto';
import { S3Client, DeleteObjectCommand, GetObjectCommand, HeadBucketCommand } from '@aws-sdk/client-s3';
import { Upload as S3Upload } from '@aws-sdk/lib-storage';
import type { Config } from './config.js';
import { ApiError, mime } from './core.js';

type Locator = { id: string; storageKey: string };
export type Span = { start: number; end: number };
export class Storage {
  private client?: S3Client;
  private bucket?: string;
  private dir: string;
  constructor(cfg: Config) {
    this.dir = join(cfg.path, 'objects');
    if (cfg.s3) {
      const { bucket, ...settings } = cfg.s3;
      this.bucket = bucket;
      this.client = new S3Client({
        ...settings,
        forcePathStyle: true,
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
      });
    } else mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }
  async ready() {
    if (this.client) await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    else await access(this.dir);
  }
  close() {
    this.client?.destroy();
  }
  async put(obj: Locator, input: Readable, limit: number) {
    let size = 0;
    const sha = createHash('sha256');
    const meter = new Transform({
      transform(chunk, _encoding, cb) {
        size += chunk.length;
        if (size > limit) return cb(new ApiError(413, 'File exceeds upload limit'));
        sha.update(chunk);
        cb(null, chunk);
      },
    });
    if (this.client) {
      const body = new PassThrough();
      const job = new S3Upload({
        client: this.client,
        params: {
          Bucket: this.bucket,
          Key: obj.storageKey,
          ContentType: mime(obj.storageKey),
          Body: body,
        },
        partSize: 8 * 1024 ** 2,
        queueSize: 2,
        leavePartsOnError: false,
      });
      const push = pipeline(input, meter, body);
      const store = job.done().catch((err) => {
        body.destroy(err);
        throw err;
      });
      const [sent, saved] = await Promise.allSettled([push, store]);
      if (sent.status === 'rejected') throw sent.reason;
      if (saved.status === 'rejected') throw saved.reason;
    } else {
      await pipeline(
        input,
        meter,
        createWriteStream(join(this.dir, obj.id), { flags: 'wx', mode: 0o600 }),
      );
    }
    if ('truncated' in input && input.truncated) throw new ApiError(413, 'File exceeds upload limit');
    return { size, sha256: sha.digest('hex') };
  }
  async open(obj: Locator, span?: Span): Promise<Readable> {
    if (this.client) {
      const response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: obj.storageKey,
          Range: span ? 'bytes=' + span.start + '-' + span.end : undefined,
        }),
      );
      return response.Body as Readable;
    }
    return createReadStream(join(this.dir, obj.id), span);
  }
  async remove(obj: Locator) {
    if (this.client)
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: obj.storageKey }));
    else await rm(join(this.dir, obj.id), { force: true });
  }
}
