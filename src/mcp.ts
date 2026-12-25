// Stdio compatibility bridge. It receives no filesystem capability and never prints credentials.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const base = new URL(process.env.FASTTRACK_URL || 'http://127.0.0.1:8787');
const token = process.env.FASTTRACK_TOKEN;
if (!token) throw new Error('Set FASTTRACK_TOKEN to a scoped access key');
if (
  base.protocol !== 'https:' &&
  !(base.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname))
)
  throw new Error('Use HTTPS or a loopback endpoint');
const info = { name: 'fasttrack-stdio', version: '0.1.0' };
const remote = new Client(info);
const transport = new StreamableHTTPClientTransport(new URL('/mcp', base), {
  requestInit: { headers: { Authorization: 'Bearer ' + token }, redirect: 'error' },
});
await remote.connect(transport);
const local = new Server(info, { capabilities: { tools: {} } });
local.setRequestHandler(ListToolsRequestSchema, ({ params }) => remote.listTools(params));
local.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  const answer = await remote.callTool(params);
  return answer;
});
local.onclose = () => {
  void remote.close();
};
await local.connect(new StdioServerTransport());
