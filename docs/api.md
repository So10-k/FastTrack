# FastTrack HTTP API

Import `GET /openapi.json` into your API client for the app-facing operations. The spec uses the configured origin and omits operator and session endpoints.

Use a scoped key as `Authorization: Bearer <key>` on management calls. Keep the key on a trusted backend. Signed PUT and file URLs carry their own authorization. All timestamps are Unix seconds.

## Delegate an upload

From a trusted backend, sign a path and a size limit. A key scoped to `agents/` must use the full prefix.

```js
const origin = process.env.FASTTRACK_URL;
const response = await fetch(origin + '/v1/uploads', {
  method: 'POST',
  headers: {
    Authorization: 'Bearer ' + process.env.FASTTRACK_TOKEN,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    key: 'agents/' + crypto.randomUUID() + '/report.pdf',
    visibility: 'private',
    expiresIn: 900,
    maxBytes: 10 * 1024 * 1024,
  }),
});
if (!response.ok) throw new Error('Could not create upload URL');
const ticket = await response.json();
```

Pass the ticket to the uploader. Send the file itself as the body. For a separate browser origin, add that origin to `FT_CORS_ORIGINS` on the server.

```js
const response = await fetch(ticket.url, { method: 'PUT', body: file });
if (!response.ok) throw new Error('Upload failed');
const { id, url, expires, sha256 } = await response.json();
```

A complete upload returns HTTP 201. The receipt includes `id`, logical `key`, `size`, `type`, `sha256`, `created`, `visibility`, `publicUrl`, `url` and `expires`. S3 mode also returns `storageKey`. A private receipt contains a signed link even for a write-only key. It only grants access to that newly uploaded file. A public receipt has a stable URL and a null expiry.

Keys are case-sensitive. Use slash-separated paths with no leading slash, empty segments, dot segments, control characters or surrounding spaces. A logical key is unique until deleted. To replace a public asset, upload a new key and switch the link. The UUID in each URL prevents reuse of old links.

### Large or resumable uploads

Use a ticket with a long enough lifetime and a maxBytes value at least as large as the file. Split bytes into sequential requests of at most `chunkBytes` (16 MiB). Each PUT must have a known length and an inclusive `Content-Range`, for example `bytes 0-1048575/3145728`. Use the **same URL** for every chunk, including the final one.

- HTTP 202 includes `offset`, the next byte to send. HTTP 201 returns the completed receipt.
- HEAD on an unused or partial ticket returns `Upload-Offset`. Resume there after an interruption. A wrong offset returns 409.
- A single unchunked PUT or the last chunk consumes the ticket. If the response is lost, look up the object before retrying. Request a fresh ticket if necessary.
- Incomplete uploads reserve staging space until expiry. Files beyond the configured staging budget require a higher staging limit or a direct single request that fits the proxy.
- The [Node example](../examples/upload.mjs) implements chunking, limited retries and checksum verification.

## Routes

| Method and path                       | Access           | Request or result                                                                                                                                              |
| ------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /healthz`, `GET /readyz`         | Public           | Process health or storage readiness                                                                                                                            |
| `GET /v1/me`                          | Key              | Folder, access scopes and server limits                                                                                                                        |
| `POST /v1/upload`                     | write            | Multipart field `file`. Query `key` is optional, otherwise a random folder is created under the scoped prefix. Optional `visibility=public` also needs publish |
| `POST /v1/uploads`                    | write            | Create a PUT ticket for `key`, optional `visibility`, `maxBytes` and `expiresIn`                                                                               |
| `PUT /put/{id}?sig=…`                 | Signed URL       | Raw bytes, optionally in chunks                                                                                                                                |
| `HEAD /put/{id}?sig=…`                | Signed URL       | Next byte offset                                                                                                                                               |
| `GET /v1/objects`                     | read             | `items`, `total`, `bytes` and `offset`. Query `prefix`, `search`, `visibility`, `sort` (newest, name or size), `limit` (1–100), `offset`                       |
| `GET /v1/objects/{id}`                | read             | Metadata for a UUID                                                                                                                                            |
| `POST /v1/objects/{id}/links`         | read             | Optional JSON `{"expiresIn":600,"download":false}` returns the links described below and `expires`                                                             |
| `PATCH /v1/objects/{id}`              | publish          | `{"visibility":"public"}`, `{"visibility":"private"}` or `{"revokeLinks":true}`. All invalidate prior signed URLs                                              |
| `DELETE /v1/objects/{id}`             | delete           | Permanent removal, HTTP 204                                                                                                                                    |
| `GET` or `HEAD /f/{id}/{name}`        | Public or signed | File delivery with a single byte range, ETag and If-None-Match                                                                                                 |
| `GET` or `HEAD /view/{id}/{name}`     | Public or signed | HTML reader for supported documents. No conversion happens until the reader requests it.                                                                       |
| `GET /render/{id}/{name}`             | Public or signed | Internal Office rendition for the reader. May respond with 422 if the file cannot be converted or 503 while busy.                                              |
| `GET` or `HEAD /download/{id}/{name}` | Public or signed | Original bytes with attachment disposition, including range support                                                                                            |
| `POST /mcp`                           | Scoped key       | Stateless Streamable HTTP MCP                                                                                                                                  |
| `GET /v1/activity`                    | Admin            | Latest 100 management events. Downloads are excluded                                                                                                           |
| `POST /v1/keys`                       | Admin            | `{"name":"Agent","prefix":"agents/","scopes":["read","write"],"expiresIn":2592000}`. The token is returned once                                                |
| `GET /v1/keys`                        | Admin            | List access keys without tokens                                                                                                                                |
| `DELETE /v1/keys/{id}`                | Admin            | Revoke the key and outstanding upload tickets                                                                                                                  |

The internal console uses `POST /v1/session` to exchange an admin token or one-use launch code for a temporary session. `DELETE /v1/session` signs out. `POST /v1/launch` accepts only the long-lived admin token and issues a one-use, 60-second code. These routes are for the local console and launcher.

## Link behavior

Upload receipts and `POST /v1/objects/{id}/links` include the following fields. Use returned URLs verbatim. The same fields are available over MCP.

| Field         | Use                                                                                                                                                                                                                                     |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shareUrl`    | Recommended for people and ShareX. Opens the reader whenever a preview is available.                                                                                                                                                    |
| `previewUrl`  | Browser reader, or null for an unsupported file or forced download.                                                                                                                                                                     |
| `url`         | Original bytes for API clients. A private inline PDF or Office URL navigated to in a browser redirects to the reader. HEAD, byte ranges and ordinary API fetches still return the source metadata or bytes. Public URLs stay cacheable. |
| `downloadUrl` | Save the original. Readers also contain a download button.                                                                                                                                                                              |
| `expires`     | Unix time in seconds shared by all links in the receipt. Null for a public upload.                                                                                                                                                      |

Metadata includes `preview` (pdf, office, text or null) and `publicPreviewUrl` (null for private or unsupported files). Use `download: true` for an attachment-only response. The reader and Office rendition both check the original signature and revision. A reader link conveys permission to access the source, including downloading it. Converting or opening a preview never extends a link's lifetime. The reader returns an HTML error page for expired or missing links.

Default privacy is private. Download links default to one hour, upload links to 15 minutes. Both accept lifetimes from one second to seven days. A key can expire sooner than a signed download it creates. Revoking a key stops API calls and pending uploads. Revoke outstanding downloads on the object itself. A public object remains public until you change its visibility or delete it.

Files are served with extension-based types. Unknown formats are downloadable binary files. HTML, SVG and similar active documents are served as attachments in a sandbox. FastTrack is for file delivery, not running uploaded websites. Public responses can be cached until their TTL elapses. Private and signed responses use `private, no-store`. Use versioned names for publicly cached assets.

## Errors

JSON errors have an `error` string. Common statuses are 400 for invalid input, 401 for bearer credentials, 403 for permission or signed-link failures, 404 for a missing object, 409 for duplicate keys or incorrect offsets, 413 for oversize uploads, 416 for invalid ranges, 429 for rate limits, 503 for temporary overload, and 507 for a full storage or staging budget. A reverse proxy can return its own errors.
