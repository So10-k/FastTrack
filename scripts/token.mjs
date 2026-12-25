import { parseEnv } from 'node:util';
import { readFileSync } from 'node:fs';
const token = parseEnv(readFileSync('.env', 'utf8')).FT_ADMIN_TOKEN;
if (!token) throw new Error('Run npm run setup first.');
process.stdout.write(token + (process.stdout.isTTY ? '\n' : ''));
