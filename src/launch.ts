// Invoked on the server via SSH. Only the one-use code leaves the host.
import { existsSync } from 'node:fs';
if (existsSync('.env')) process.loadEnvFile('.env');
const port = Number(process.env.FT_PORT || 8787);
const response = await fetch('http://127.0.0.1:' + port + '/v1/launch', {
  method: 'POST',
  redirect: 'error',
  headers: { Authorization: 'Bearer ' + process.env.FT_ADMIN_TOKEN },
});
if (!response.ok) throw new Error('Could not issue a one-use login code');
const { code } = (await response.json()) as { code: string };
process.stdout.write(code);
