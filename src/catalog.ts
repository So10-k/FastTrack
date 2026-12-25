import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ApiError, check, hash, matches, mime, now, permissions, random } from './core.js';
import type { FileObject, Principal, Permission, Upload } from './core.js';
import type { Config } from './config.js';

type Ticket = Upload & { id: string; actor: string; expires: number; maxBytes: number };
type KeyRow = {
  id: string;
  name: string;
  prefix: string;
  scopes: string;
  created: number;
  expires: number | null;
};
type State = 'pending' | 'ready' | 'removing';

export class Catalog {
  readonly db: DatabaseSync;
  readonly admin: Principal = {
    id: 'admin',
    name: 'Administrator',
    admin: true,
    prefix: '',
    scopes: [...permissions],
  };
  private cfg: Config;
  constructor(cfg: Config) {
    this.cfg = cfg;
    mkdirSync(cfg.path, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(cfg.path, 'catalog.sqlite'));
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS objects (
        id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, type TEXT NOT NULL,
        size INTEGER NOT NULL DEFAULT 0, sha256 TEXT NOT NULL DEFAULT '',
        created INTEGER NOT NULL, visibility TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 0, storageKey TEXT NOT NULL UNIQUE,
        state TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS objects_created ON objects(state,created DESC,id);
      CREATE TABLE IF NOT EXISTS tokens (
        id TEXT PRIMARY KEY, digest TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
        prefix TEXT NOT NULL, scopes TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER
      );
      CREATE TABLE IF NOT EXISTS tickets (
        id TEXT PRIMARY KEY, key TEXT NOT NULL, visibility TEXT NOT NULL,
        actor TEXT NOT NULL, expires INTEGER NOT NULL, maxBytes INTEGER NOT NULL, reserved INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS ticket_expiry ON tickets(expires);
      CREATE TABLE IF NOT EXISTS activity (
        n INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL,
        target TEXT NOT NULL, created INTEGER NOT NULL
      );
    `);
    const identity = cfg.s3 ? 's3:' + cfg.s3.bucket : 'disk';
    this.db.prepare("INSERT OR IGNORE INTO settings VALUES('storage',?)").run(identity);
    if (this.db.prepare("SELECT v FROM settings WHERE k='storage'").get()?.v !== identity)
      throw new Error(
        'This catalog belongs to a different storage backend. Restore its settings or choose a new FT_DATA directory.',
      );
  }
  close() {
    this.db.close();
  }
  log(p: Principal, action: string, target: string) {
    const row = this.db
      .prepare('INSERT INTO activity(actor,action,target,created) VALUES(?,?,?,?)')
      .run(p.name, action, target, now());
    if (Number(row.lastInsertRowid) % 100 === 0)
      this.db.prepare('DELETE FROM activity WHERE n<=?').run(Number(row.lastInsertRowid) - 2000);
  }
  activity() {
    return this.db
      .prepare('SELECT actor,action,target,created FROM activity ORDER BY n DESC LIMIT 100')
      .all();
  }
  auth(token: string): Principal {
    if (matches(token, this.cfg.admin)) return this.admin;
    const row = this.db.prepare('SELECT id FROM tokens WHERE digest=?').get(hash(token));
    if (!row) throw new ApiError(401, 'Invalid access key');
    return this.byActor(String(row.id));
  }
  byActor(actor: string): Principal {
    if (actor === 'admin') return this.admin;
    const row = this.db
      .prepare('SELECT id,name,prefix,scopes FROM tokens WHERE id=? AND (expires IS NULL OR expires>?)')
      .get(actor, now()) as KeyRow | undefined;
    if (!row) throw new ApiError(401, 'Expired or revoked access key');
    return { ...row, admin: false, scopes: JSON.parse(row.scopes) };
  }
  issue(name: string, prefix: string, scopes: Permission[], lifetime?: number) {
    const token = 'ft_' + random(),
      id = randomUUID(),
      created = now(),
      expires = lifetime ? created + lifetime : null;
    this.db
      .prepare('INSERT INTO tokens VALUES(?,?,?,?,?,?,?)')
      .run(id, hash(token), name, prefix, JSON.stringify(scopes), created, expires);
    this.log(this.admin, 'Created key', name);
    return { id, name, prefix, scopes, created, expires, token };
  }
  keys() {
    return (
      this.db
        .prepare(
          'SELECT id,name,prefix,scopes,created,expires FROM tokens ORDER BY created DESC,rowid DESC',
        )
        .all() as KeyRow[]
    ).map((k) => ({ ...k, scopes: JSON.parse(k.scopes) }));
  }
  revoke(id: string) {
    const row = this.db.prepare('DELETE FROM tokens WHERE id=? RETURNING name').get(id);
    if (!row) throw new ApiError(404, 'Key not found');
    this.db.prepare('DELETE FROM tickets WHERE actor=?').run(id);
    this.log(this.admin, 'Revoked key', String(row.name));
  }
  ticket(p: Principal, u: Upload, ttl: number, maxBytes: number): Ticket {
    this.purgeTickets();
    const t = { id: randomUUID(), ...u, actor: p.id, expires: now() + ttl, maxBytes };
    this.db
      .prepare('INSERT INTO tickets VALUES(?,?,?,?,?,?,0)')
      .run(t.id, t.key, t.visibility, t.actor, t.expires, maxBytes);
    this.log(p, 'Signed upload', u.key);
    return t;
  }
  bytes() {
    return Number(
      this.db.prepare("SELECT coalesce(sum(size),0) AS used FROM objects WHERE state='ready'").get()!
        .used,
    );
  }
  claimSpace(id: string, total: number, limit: number) {
    const row = this.db.prepare('SELECT reserved FROM tickets WHERE id=?').get(id);
    if (!row) throw new ApiError(403, 'Upload expired');
    if (row.reserved && row.reserved !== total) throw new ApiError(409, 'Total size changed');
    if (row.reserved) return;
    const used = Number(
      this.db.prepare('SELECT coalesce(sum(reserved),0) AS used FROM tickets').get()!.used,
    );
    if (used + total > limit) throw new ApiError(507, 'Temporary upload storage full');
    this.db.prepare('UPDATE tickets SET reserved=? WHERE id=?').run(total, id);
  }
  purgeTickets() {
    this.db.prepare('DELETE FROM tickets WHERE expires<=?').run(now());
  }
  getTicket(id: string) {
    const t = this.db.prepare('SELECT * FROM tickets WHERE id=? AND expires>?').get(id, now()) as
      Ticket | undefined;
    if (!t) throw new ApiError(403, 'Upload link expired or already used');
    return t;
  }
  consumeTicket(id: string) {
    this.db.prepare('DELETE FROM tickets WHERE id=?').run(id);
  }
  reserve(u: Upload) {
    const id = randomUUID();
    // Never let a user-chosen path address a local file or replace an old object.
    const storageKey = 'objects/' + id + '/' + u.key;
    const result = this.db
      .prepare(
        "INSERT OR IGNORE INTO objects(id,key,type,created,visibility,storageKey,state) VALUES(?,?,?,?,?,?,'pending')",
      )
      .run(id, u.key, mime(u.key), now(), u.visibility, storageKey);
    if (!result.changes) throw new ApiError(409, 'This object key already exists. Choose a new path.');
    return { id, storageKey };
  }
  finish(p: Principal, id: string, size: number, sha256: string) {
    this.byActor(p.id);
    this.db
      .prepare(
        "UPDATE objects SET size=?,sha256=?,state='ready',created=? WHERE id=? AND state='pending'",
      )
      .run(size, sha256, now(), id);
    const result = this.get(id);
    this.log(p, 'Uploaded', result.key);
    return result;
  }
  mark(id: string, state: State) {
    this.db.prepare('UPDATE objects SET state=? WHERE id=?').run(state, id);
  }
  forget(id: string) {
    this.db.prepare("DELETE FROM objects WHERE id=? AND state!='ready'").run(id);
  }
  incomplete() {
    return this.db.prepare("SELECT id,storageKey FROM objects WHERE state!='ready'").all() as {
      id: string;
      storageKey: string;
    }[];
  }
  get(id: string): FileObject {
    const data = this.db
      .prepare(
        "SELECT id,key,type,size,sha256,created,visibility,revision,storageKey FROM objects WHERE id=? AND state='ready'",
      )
      .get(id);
    if (!data) throw new ApiError(404, 'Object not found');
    return data as FileObject;
  }
  list(
    p: Principal,
    q: {
      prefix?: string;
      search?: string;
      visibility?: string;
      limit: number;
      offset: number;
      sort: string;
    },
  ) {
    const prefix = q.prefix ?? p.prefix;
    check(p, 'read', prefix);
    const where = ` FROM objects WHERE state='ready' AND instr(key,?)=1 AND instr(lower(key),lower(?))>0 AND (?='' OR visibility=?)`;
    const args = [prefix, q.search ?? '', q.visibility ?? '', q.visibility ?? ''];
    const order =
      q.sort === 'size'
        ? 'size DESC'
        : q.sort === 'name'
          ? 'key COLLATE NOCASE'
          : 'created DESC,rowid DESC';
    const items = this.db
      .prepare(
        'SELECT id,key,type,size,sha256,created,visibility,revision,storageKey' +
          where +
          ' ORDER BY ' +
          order +
          ' LIMIT ? OFFSET ?',
      )
      .all(...args, q.limit, q.offset) as FileObject[];
    const count = this.db
      .prepare('SELECT count(*) AS total, coalesce(sum(size),0) AS bytes' + where)
      .get(...args)!;
    return { items, total: Number(count.total), bytes: Number(count.bytes), offset: q.offset };
  }
  change(p: Principal, id: string, visibility?: Upload['visibility']) {
    const file = this.get(id);
    check(p, 'publish', file.key);
    this.db
      .prepare('UPDATE objects SET visibility=?,revision=revision+1 WHERE id=?')
      .run(visibility ?? file.visibility, id);
    this.log(p, visibility ? 'Made ' + visibility : 'Revoked links', file.key);
    return this.get(id);
  }
}
