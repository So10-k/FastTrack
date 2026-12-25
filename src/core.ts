import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { lookup } from 'mime-types';
import { z } from 'zod';

export class ApiError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}
export const now = () => Math.floor(Date.now() / 1000);
export const random = () => randomBytes(32).toString('base64url');
export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export const matches = (a: string, b: string) =>
  timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));
export const permissions = ['read', 'write', 'publish', 'delete'] as const;
export type Permission = (typeof permissions)[number];
export type Principal = {
  id: string;
  name: string;
  prefix: string;
  scopes: Permission[];
  admin: boolean;
};
export type FileObject = {
  id: string;
  key: string;
  visibility: 'private' | 'public';
  type: string;
  size: number;
  sha256: string;
  created: number;
  revision: number;
  storageKey: string;
};
export type Upload = { key: string; visibility: 'private' | 'public' };
export const id = z.string().uuid();
export const ttl = z.number().int().min(1).max(604800);
export const visibility = z.enum(['private', 'public']);
export const key = z
  .string()
  .min(1)
  .max(512)
  .refine(
    (k) =>
      k.isWellFormed() &&
      Buffer.byteLength(k) <= 900 &&
      !/[\\\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(k) &&
      k
        .split('/')
        .every((v) => v.trim() === v && v && v !== '.' && v !== '..' && Buffer.byteLength(v) <= 240),
    'Use a path like reports/Q1.pdf without empty, dot or control segments',
  );
export const prefix = z
  .string()
  .max(400)
  .refine(
    (p) => p === '' || (p.endsWith('/') && key.safeParse(p + 'x').success),
    'A non-empty prefix must be a folder ending in /',
  );
export const uploadSchema = z.object({ key, visibility: visibility.default('private') }).strict();
export const nameOf = (k: string) => k.split('/').at(-1)!;
export const mime = (k: string) => lookup(nameOf(k)) || 'application/octet-stream';
export function check(p: Principal, scope: Permission, k: string) {
  if (!p.scopes.includes(scope) || !k.startsWith(p.prefix))
    throw new ApiError(403, 'Access key does not cover this action or prefix');
}
export function checkUpload(p: Principal, u: Upload) {
  check(p, 'write', u.key);
  if (u.visibility === 'public') check(p, 'publish', u.key);
}
export function requireAdmin(p: Principal) {
  if (!p.admin) throw new ApiError(403, 'An administrator is required');
}
