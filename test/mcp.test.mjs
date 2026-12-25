import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { setup } from './helpers.mjs';

for (const type of ['http', 'stdio'])
  test('MCP ' + type + ' works with official client and scoped tools', { timeout: 25000 }, async (t) => {
    const { base, createKey } = await setup(t);
    const { token } = await createKey(['read', 'write']);
    const c = new Client({ name: 'fasttrack-test', version: '1' });
    const transport =
      type === 'http'
        ? new StreamableHTTPClientTransport(new URL('/mcp', base), {
            requestInit: { headers: { Authorization: 'Bearer ' + token } },
          })
        : new StdioClientTransport({
            command: process.execPath,
            args: ['dist/mcp.js'],
            env: { FASTTRACK_URL: base, FASTTRACK_TOKEN: token },
          });
    try {
      await c.connect(transport);
      const tools = (await c.listTools()).tools.map((t) => t.name);
      assert.ok(tools.includes('sign_upload'));
      assert.ok(!tools.includes('set_visibility') && !tools.includes('delete_object'));
      const call = (name, args) => c.callTool({ name, arguments: args });
      const acct = await call('account', {});
      assert.equal(acct.structuredContent.prefix, 'agents/');
      assert.ok((await call('upload_text', { key: 'x', text: 'wrong' })).isError);
      const answer = await call('upload_text', { key: 'agents/hello.txt', text: 'こんにちは!' });
      assert.ok(!answer.isError);
      const { id } = answer.structuredContent;
      const link = (await call('sign_download', { id, expiresIn: 60 })).structuredContent;
      assert.equal(answer.structuredContent.previewUrl, answer.structuredContent.shareUrl);
      assert.equal(link.shareUrl, link.previewUrl);
      assert.match((await fetch(link.previewUrl)).headers.get('content-type'), /^text\/html/);
      assert.match((await fetch(link.downloadUrl)).headers.get('content-disposition'), /^attachment/);
      assert.equal(await (await fetch(link.url)).text(), 'こんにちは!');
      assert.equal((await call('get_object', { id })).structuredContent.key, 'agents/hello.txt');
      const binary = (await call('upload_base64', { key: 'agents/zero.bin', base64: 'AAEC' }))
        .structuredContent;
      assert.deepEqual(
        new Uint8Array(await (await fetch(binary.url)).arrayBuffer()),
        new Uint8Array([0, 1, 2]),
      );
      const ticket = (await call('sign_upload', { key: 'agents/data.bin' })).structuredContent;
      assert.equal((await fetch(ticket.url, { method: 'PUT', body: 'data' })).status, 201);
      assert.equal((await call('list_objects', {})).structuredContent.total, 3);
    } finally {
      await c.close();
    }
  });
