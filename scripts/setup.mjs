import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

if (existsSync('.env')) {
  console.log('Using existing .env. No settings changed.');
} else {
  const secret = () => randomBytes(32).toString('base64url');
  const s3 = process.argv.includes('--s3');
  const vars = {
    FT_ADMIN_TOKEN: 'ft_admin_' + secret(),
    FT_SIGNING_KEY: secret(),
    FT_STORAGE: s3 ? 's3' : 'disk',
    FT_S3_ACCESS_KEY: 'ft' + randomBytes(10).toString('hex'),
    FT_S3_SECRET_KEY: secret(),
  };
  let template = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
  for (const [key, value] of Object.entries(vars))
    template = template.replace(new RegExp('^' + key + '=.*$', 'm'), key + '=' + value);
  writeFileSync('.env', template, { flag: 'wx', mode: 0o600 });
  console.log('Created .env. Keep a private backup. Use npm run --silent token to sign in.');
  console.log(s3 ? 'Start with docker compose up -d --build' : 'Start with npm start');
}
