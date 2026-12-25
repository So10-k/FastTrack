# Contributing

Use Node.js 24.14 or newer. Run `npm ci`, then `npm test`. The default suite uses temporary local storage and both MCP transports. The optional integration test needs a dedicated S3 service as described in the [README](README.md#development).

Keep API behavior documented, add focused regression tests, and run `npm run check` before opening a pull request. Run `npm run format` for consistent formatting. Use dummy data for screenshots. Leave `.env`, downloaded ShareX configs, signed URLs, and real credentials out of commits and issue reports.
