import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const version = String(packageJson.version);
const productName = String(packageJson.productName);

const rendererCssPath = path.join(root, 'out', 'renderer', 'assets');
const installerPath = path.join(root, 'release', `${productName} Setup ${version}.exe`);
const unpackedExePath = path.join(root, 'release', 'win-unpacked', `${productName}.exe`);

async function latestRendererTimestamp() {
  const cssFiles = await readdir(rendererCssPath, { withFileTypes: true });
  const timestamps = await Promise.all(
    cssFiles
      .filter((entry) => entry.isFile())
      .map(async (entry) => (await stat(path.join(rendererCssPath, entry.name))).mtimeMs),
  );
  return Math.max(...timestamps, 0);
}

const [latestRendererAssetTime, installerStats, unpackedExeStats] = await Promise.all([
  latestRendererTimestamp(),
  stat(installerPath),
  stat(unpackedExePath),
]);

if (installerStats.mtimeMs < latestRendererAssetTime || unpackedExeStats.mtimeMs < latestRendererAssetTime) {
  throw new Error(
    `Release artifacts are stale. Installer mtime=${installerStats.mtime.toISOString()}, unpacked EXE mtime=${unpackedExeStats.mtime.toISOString()}, renderer assets newer.`,
  );
}
