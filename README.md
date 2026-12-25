# FastTrack

Self-hosted file storage for apps, AI agents and ShareX. Upload a file, keep it private with an expiring link, or publish it at a cacheable URL. Run on local disk or bring up a private S3 service with Docker Compose.

[Quick start](#quick-start) · [Document previews](#document-previews) · [MCP](#connect-an-agent) · [ShareX](#sharex) · [API](docs/api.md) · [Deployment](#deployment)

![FastTrack object browser with sample files](docs/console.png)

## Quick start

For a local install, use Node.js 24.14+ and npm.

```sh
git clone https://github.com/So10-k/FastTrack.git
cd FastTrack
npm ci
npm start
```

Open [the console](http://127.0.0.1:8787). In a second terminal in the same directory, run `npm run --silent token` to see the admin token. Keep it private. First startup creates an owner-only `.env` file and a `data/` directory. Existing settings are preserved.

Drag in any file, select **Private** or **Public**, and choose **Upload**. The link button on a private file creates a fresh signed URL. Open the row to set a lifetime or revoke prior links.

## Document previews

Choose the eye icon to read a document in your browser. Copy link opens the reader for supported documents. Under **Object details → Open as**, choose **Direct file** for an application or **Download original** to save the source file. The reader supports thumbnails, page jumps, selectable text, zoom, fit width and full screen. On a phone, scroll to read or zoom for detail.

| Format                                                 | Browser view                                                                              | Installation                 |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------- | ---------------------------- |
| PDF                                                    | Paginated reader using a locally served [PDF.js](https://mozilla.github.io/pdf.js/) build | Node or Compose              |
| DOC, DOCX, XLS, XLSX, PPT, PPTX, ODT, ODS, ODP and RTF | Read-only pages converted on demand by [LibreOffice](https://www.libreoffice.org/)        | Compose, up to 32 MiB        |
| TXT, Markdown, JSON, CSV, TSV and log files            | Selectable plain text with wrapping                                                       | Node or Compose, up to 4 MiB |

The reader uses the original link's access rules. Anyone with the preview can also download the original. Revoking a link stops new requests, including requests for cached pages. Already received copies remain on the recipient's device.

The [isolated Office worker](docs/deployment.md#office-previews) runs locally without an external document service. Layout, formulas and fonts may differ from the original application. Previewing a workbook uses its printable sheets. A protected or unsupported document can still be downloaded. The source file is never overwritten.

## Deployment

The included stack runs FastTrack, the Office worker and [SeaweedFS](https://github.com/seaweedfs/seaweedfs) on a single machine. Start in a fresh checkout with Docker Compose and Node.js.

```sh
node scripts/setup.mjs --s3
# For a remote host, set FT_ORIGIN in .env to your HTTPS origin before startup.
docker compose up -d --build --wait
curl --fail http://127.0.0.1:8787/readyz
```

Both published ports bind to loopback. Put [Nginx](examples/nginx.conf) or a TLS proxy in front of **8787**. Keep the native S3 API on **8333** private. See the [operations guide](docs/deployment.md) for backups, existing S3 buckets and CDN settings.

FastTrack stores its catalog, access keys and link revisions in SQLite. In S3 mode, SeaweedFS serves the AWS-compatible storage API. FastTrack exposes its own HTTP API and signed links, with an optional CDN in front. Use FastTrack for managed writes. Direct S3 uploads do not populate the catalog. Local disk and Compose use separate data stores.

## Connect an agent

1. In **Integrations → AI agents**, create a key. The defaults allow reads and uploads under `agents/`. Publishing and deletion are separate permissions.
2. Store the key in your client’s secret store or set `FASTTRACK_TOKEN` in its environment. The MCP endpoint rejects the admin token.
3. Connect with Streamable HTTP at `https://files.example.com/mcp` using bearer authentication. Replace the hostname with your own.

For [Codex](https://developers.openai.com/codex/mcp/), add this to the client configuration.

```toml
[mcp_servers.fasttrack]
url = "https://files.example.com/mcp"
bearer_token_env_var = "FASTTRACK_TOKEN"
```

Try asking the agent to “Save this summary privately as agents/summary.md and give me a link that expires in 15 minutes.”

For stdio clients, run `npm ci && npm run build`. Point the client at `node /absolute/path/to/FastTrack/dist/mcp.js` with `FASTTRACK_URL` and `FASTTRACK_TOKEN` in its environment. The bridge connects to a running FastTrack server. Both transports use the [official MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk) and support clients that can supply a static bearer token. No OAuth flow is included.

| Tool                         | Permission     | Purpose                                                |
| ---------------------------- | -------------- | ------------------------------------------------------ |
| `account`                    | Any scoped key | Discover allowed folder, scopes and size limit         |
| `list_objects`, `get_object` | read           | Search or inspect metadata                             |
| `sign_download`              | read           | Issue expiring links to view and download the original |
| `upload_text`                | write          | Save up to 256 KiB of UTF-8 text                       |
| `upload_base64`              | write          | Save up to 192 KiB of binary data                      |
| `sign_upload`                | write          | Issue a one-use PUT URL for larger files               |
| `set_visibility`             | publish        | Publish or privatize a file and invalidate prior links |
| `delete_object`              | delete         | Permanently remove a file                              |

Only tools covered by the key are listed. Public uploads require both write and publish. The MCP server never opens paths on the client computer. To send large files, call `sign_upload`, then send raw bytes to the returned URL. The response includes the share link.

Use `shareUrl` when replying to a person, `downloadUrl` to save a copy and `url` when an app needs raw bytes. The same fields appear on upload receipts and on `sign_download`. If `previewUrl` is null, `shareUrl` falls back to the file URL. Set `download: true` to request only the attachment link.

## Upload from an app

Import the [OpenAPI 3.1 description](public/openapi.json) from `/openapi.json` on your deployment to get the configured server URL. Create a scoped key in **Access keys**. With `FASTTRACK_URL` and `FASTTRACK_TOKEN` set, use either of these examples.

```sh
curl --fail-with-body -H "Authorization: Bearer $FASTTRACK_TOKEN" \
  -F "file=@./report.pdf" "$FASTTRACK_URL/v1/upload"

node examples/upload.mjs ./video.mp4 --key agents/video.mp4
```

The [standalone uploader](examples/upload.mjs) needs only Node.js. It splits large files into chunks and checks the SHA-256 receipt. Add `--public` for a public URL. Keep signed URLs out of build logs. See the [API guide](docs/api.md) for delegated browser uploads, permissions, ranges and link rotation.

## ShareX

Open **Integrations → Set up ShareX**. Pick a folder and choose private expiring links or public links. Create the key, download `FastTrack.sxcu`, and double-click the file on Windows to import it as a [ShareX custom uploader](https://getsharex.com/docs/custom-uploader.html). Select it as the destination for images and files. The config contains a live key. Keep the file private and revoke that key when the device is retired.

## Development

```sh
npm ci
npm test
npm run check
```

To test against a running Compose S3 service, run `FT_TEST_S3=1 node --env-file=.env --test test/s3.test.mjs` after building. The tests generate unique storage keys and remove their objects. Use a dedicated test bucket.

FastTrack is designed for a single operator and a single application process. The bundled stack has one copy of the data. Plan backups before storing irreplaceable files. [MIT license](LICENSE).
