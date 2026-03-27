import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const targetPath = path.join(root, 'build', 'google-oauth.local.json');

function normalizeConfig(candidate) {
  if (!candidate || typeof candidate !== 'object') {
    return null;
  }

  // Support standard Google Cloud Console downloaded JSON formats
  const web = candidate.web || {};
  const installed = candidate.installed || {};

  const clientId = (
    typeof candidate.clientId === 'string' ? candidate.clientId :
      typeof web.client_id === 'string' ? web.client_id :
        typeof installed.client_id === 'string' ? installed.client_id :
          ''
  ).trim();

  const clientSecret = (
    typeof candidate.clientSecret === 'string' ? candidate.clientSecret :
      typeof web.client_secret === 'string' ? web.client_secret :
        typeof installed.client_secret === 'string' ? installed.client_secret :
          ''
  ).trim();

  if (!clientId) {
    return null;
  }

  return {
    clientId,
    ...(clientSecret ? { clientSecret } : {}),
  };
}

async function readExistingConfig() {
  try {
    return normalizeConfig(JSON.parse(await readFile(targetPath, 'utf8')));
  } catch {
    return null;
  }
}

function readEnvConfig() {
  return normalizeConfig({
    clientId:
      process.env.PROTON_COMPANION_GOOGLE_CLIENT_ID?.trim() ||
      process.env.PROTON_COMPANION_GMAIL_CLIENT_ID?.trim() ||
      '',
    clientSecret:
      process.env.PROTON_COMPANION_GOOGLE_CLIENT_SECRET?.trim() ||
      process.env.PROTON_COMPANION_GMAIL_CLIENT_SECRET?.trim() ||
      '',
  });
}

const resolvedConfig = readEnvConfig() ?? (await readExistingConfig()) ?? { clientId: '', clientSecret: '' };

await mkdir(path.dirname(targetPath), { recursive: true });
await writeFile(targetPath, `${JSON.stringify(resolvedConfig, null, 2)}\n`, 'utf8');

if (!resolvedConfig.clientId) {
  console.warn('prepare-google-oauth: build/google-oauth.local.json is empty; packaged Gmail sign-in will stay disabled until a valid Google desktop OAuth client is supplied.');
}
