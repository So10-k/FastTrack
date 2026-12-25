# Operating FastTrack

## Install

For local development run `npm ci && npm start` with Node 24.14+ in a fresh checkout. The default process binds to 127.0.0.1 and stores everything in `data/`.

For an S3-backed server, start with a fresh checkout and a recent Docker Compose installation.

```sh
node scripts/setup.mjs --s3
# Edit FT_ORIGIN in .env before starting.
docker compose up -d --build --wait
docker compose ps
curl --fail http://127.0.0.1:8787/readyz
```

If the host has Docker but no Node, generate the initial configuration with the same Node image as the app.

```sh
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/app" -w /app \
  node:24-bookworm-slim node scripts/setup.mjs --s3
```

The installer will not replace an existing `.env`. Use a distinct install directory for a second instance. Compose overrides the container host, port, storage mode, S3 endpoint and data directory. The host port settings still control Docker's loopback mappings.

### Network and HTTPS

1. Choose a dedicated hostname. Point DNS at the proxy and provision a certificate. Set `FT_ORIGIN` to the exact HTTPS origin with no trailing slash.
2. Copy [the Nginx example](../examples/nginx.conf), set the hostname, certificate files and loopback port, then validate with `nginx -t` before a graceful reload. Proxy the full site. Forward the authorization header and retain the query string. The example turns access logging off for this site.
3. Keep SeaweedFS private. Only FastTrack should be routed through a public reverse proxy. Do not expose storage admin, filer or volume ports.
4. Verify `/readyz` over HTTPS. Sign in using the token in the server's `.env` or run `node scripts/token.mjs` in a private terminal. With Compose, `docker compose exec -T fasttrack node dist/launch.js` outputs a one-use login code that can be pasted into the admin token field. It expires after 60 seconds.
5. Generate separate keys for apps and agents. Default new agent keys are limited to the `agents/` folder and expire in 30 days.

### Edge caching

A single host provides the origin. An optional CDN can cache public bytes near readers. Keep cache keys sensitive to the full path and query string. Respect origin cache headers and **bypass caching for signed requests, the console, /mcp, /put/ and /v1/**. Never apply an unconditional cache-everything rule. Public asset URLs are distinct per object. A public-to-private change invalidates access at the origin, but caches can serve earlier public copies until expiry. Purge the CDN if necessary. Avoid recording signed query strings in proxy, CDN and analytics logs.

Cloudflare users can review [default cache behavior](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/) and [per-request upload limits](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/). The console and standalone Node uploader use 16 MiB chunks for large files. ShareX and multipart form submissions use a single request, which must fit the proxy limit.

## Storage

The Compose stack runs SeaweedFS with a persistent Docker volume and an S3-compatible API at `http://127.0.0.1:8333`. Treat the generated storage credentials as administrative. Client keys are FastTrack bearer tokens and cannot log in to S3. Use the AWS CLI with a trusted local profile configured for this endpoint and the values of FT_S3_ACCESS_KEY and FT_S3_SECRET_KEY.

```sh
aws --profile fasttrack --region us-east-1 --endpoint-url http://127.0.0.1:8333 \
  s3 ls s3://fasttrack/objects/ --recursive
```

The default bucket is `fasttrack`. Each stored object has a key of the form `objects/<uuid>/<logical key>`. Use the exact `storageKey` from the API or console to retrieve bytes. Only FastTrack should write this namespace. Direct S3 edits bypass access controls, catalog state, checksums and revocation. For unrelated native S3 applications use separate buckets and appropriate credentials.

To use an existing S3-compatible service, run FastTrack directly with Node and a fresh catalog. Set `FT_STORAGE=s3`, the endpoint origin, region, credentials and an existing private bucket. The adapter uses path-style requests. The service needs HeadBucket and object read, put, multipart upload, abort and delete access. Use TLS for remote storage. Test with a disposable bucket before production. Never switch an existing catalog to an unrelated bucket.

## Configuration

| Variable                           | Default                     | Purpose                                                                        |
| ---------------------------------- | --------------------------- | ------------------------------------------------------------------------------ |
| FT_ORIGIN                          | http://127.0.0.1:8787       | External origin and signed-link base                                           |
| FT_HOST, FT_PORT                   | 127.0.0.1, 8787             | Node listener or published Compose app port                                    |
| FT_DATA                            | ./data                      | Catalog, staging and optional local objects                                    |
| FT_ADMIN_TOKEN, FT_SIGNING_KEY     | Generated separately        | Operator access and link signing                                               |
| FT_STORAGE                         | disk                        | disk or s3                                                                     |
| FT_MAX_BYTES                       | 1073741824                  | Per-file limit, 1 GiB                                                          |
| FT_QUOTA_BYTES                     | 53687091200                 | Total committed file bytes, 50 GiB                                             |
| FT_STAGING_BYTES                   | 4294967296                  | Temporary chunk reservations, 4 GiB                                            |
| FT_MAX_CONCURRENT_UPLOADS          | 4                           | Parallel writes                                                                |
| FT_DEFAULT_LINK_TTL                | 3600                        | Private receipt lifetime in seconds                                            |
| FT_PUBLIC_TTL                      | 300                         | Public cache lifetime in seconds, zero disables caching                        |
| FT_CORS_ORIGINS                    | Empty                       | Comma-separated origins allowed to use signed PUT from a browser               |
| FT_OFFICE_SOCKET                   | Unset on bare Node          | Path to the Office converter's Unix socket. Compose supplies it automatically. |
| FT_S3_ENDPOINT, FT_S3_PORT         | http://127.0.0.1:8333, 8333 | S3 service origin and published Compose storage port                           |
| FT_S3_BUCKET, FT_S3_REGION         | fasttrack, us-east-1        | S3 location                                                                    |
| FT_S3_ACCESS_KEY, FT_S3_SECRET_KEY | Generated                   | Private S3 credentials                                                         |

Keep physical disk headroom for staged files, concurrent uploads, the database, and SeaweedFS space reclamation. The logical quota is not a disk reservation. A single operator can create many keys, but quotas apply to the deployment as a whole.

## Office previews

Compose builds the `preview` service from Debian's LibreOffice packages. It shares only the `preview-ipc` socket directory with FastTrack. The app sends the format and source bytes to the worker over a Unix socket. The worker runs unprivileged, has no network interface beyond loopback, sees no credentials or storage volume, and uses a temporary profile for each conversion. Its writable workspace is a 512 MiB tmpfs. Macros and document link updates are disabled on load. Keep the image up to date by periodically rebuilding it with current packages.

The worker processes one file at a time with a 45-second conversion timeout. It accepts original files up to 32 MiB and returns at most 64 MiB of PDF. Packaged documents are limited to 20,000 entries and 256 MiB of uncompressed content. The app deduplicates concurrent requests for the same object and caches up to 96 MiB of rendered PDFs in memory for five minutes. It checks access even on cache hits and after conversion. The worker socket and preview cache need no backup.

For an existing Compose deployment, preserve the original `.env`, project name and volumes. Build and start the worker, then update the app with `docker compose up -d --build --wait`. No catalog migration is required. Direct Node deployments provide PDF and text previews without a worker. To enable Office previews there, point `FT_OFFICE_SOCKET` at a socket shared with an isolated worker running as the same numeric user. Keep the worker off public networks.

Serve `/view/`, `/render/`, `/download/`, `/pdfjs/`, `/viewer.js` and `/viewer.css` through the same origin as the app. Preserve query strings, content types and response cache directives. Never force an edge cache for reader pages, Office conversions or signed requests.

## Backup and recovery

Run only **one application process per catalog**. FastTrack removes unfinished upload records and completes pending deletions during startup. The stack has no automatic replication or off-site backup. Store a separate protected backup of `.env`, the catalog **and** corresponding file bytes. Never publish those files.

A consistent cold backup for the default Compose project uses a short maintenance window. Stop writes from any direct S3 clients as well. The following commands use the default Docker volume names and a private directory outside the checkout.

```sh
set -eu
umask 077
backup="$(mktemp -d ../fasttrack-backup.XXXXXXXX)"
backup="$(cd "$backup" && pwd)"
cp .env "$backup/settings.env"
docker compose stop
trap 'docker compose start' EXIT
for volume in fasttrack_catalog fasttrack_storage; do
  docker volume inspect "$volume" >/dev/null
  docker run --rm -v "$volume:/source:ro" -v "$backup:/backup" \
    node:24-bookworm-slim tar -C /source -czf "/backup/$volume.tar.gz" .
done
docker compose start
trap - EXIT
```

Copy the backup to protected storage on a separate machine. To restore, use a fresh host or a separate project with empty volumes. Restore the saved settings and extract each archive into the corresponding volume while stopped, preserving ownership. Start the stack, verify `/readyz`, list the expected keys, compare the SHA-256 of a downloaded sample and test a new signed link. Never extract a backup over live data. In disk mode, stop the process and preserve `.env` and the entire FT_DATA directory together.

## Updates and rotation

Back up first. Check out a reviewed release, then run `docker compose up -d --build --wait`. For a Node deployment run `npm ci` and restart with `npm start`. Restarts clear short-lived console sessions. Change FT_ADMIN_TOKEN to rotate the long-lived admin credential. Change FT_SIGNING_KEY to invalidate all existing signed links and pending signed uploads. Restart after changing settings. Revoke scoped keys in the console. Never run `docker compose down -v` on a deployment whose data you intend to keep.
