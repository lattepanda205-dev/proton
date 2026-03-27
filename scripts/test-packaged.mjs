import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const productName = String(packageJson.productName);
const version = String(packageJson.version);
const executablePath = path.join(root, 'release', 'win-unpacked', `${productName}.exe`);
const packagedOAuthConfigPath = path.join(root, 'release', 'win-unpacked', 'resources', 'assets', 'google-oauth.json');

const runNodeScript = (scriptPath, extraEnv = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath], {
      cwd: root,
      env: {
        ...process.env,
        ...extraEnv,
      },
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${path.basename(scriptPath)} exited with code ${code ?? 'unknown'}.`));
    });
  });

const originalPackagedOAuthConfig = await readFile(packagedOAuthConfigPath, 'utf8');

try {
  await writeFile(packagedOAuthConfigPath, `${JSON.stringify({ clientId: 'mock-google-client-id' }, null, 2)}\n`, 'utf8');
  await runNodeScript(path.join(root, 'scripts', 'verify-release-freshness.mjs'));
  await runNodeScript(path.join(root, 'scripts', 'test-e2e.mjs'), {
    PROTON_COMPANION_ELECTRON_EXECUTABLE_PATH: executablePath,
    PROTON_COMPANION_EXPECT_APP_VERSION: version,
  });
} finally {
  await writeFile(packagedOAuthConfigPath, originalPackagedOAuthConfig, 'utf8');
}
