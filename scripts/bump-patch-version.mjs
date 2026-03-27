import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageJsonPath = path.join(root, 'package.json');
const packageLockPath = path.join(root, 'package-lock.json');

const packageJson = JSON.parse(await readFile(packageJsonPath, 'utf8'));
const versionParts = String(packageJson.version).split('.').map((part) => Number.parseInt(part, 10));

if (versionParts.length !== 3 || versionParts.some((part) => !Number.isFinite(part) || part < 0)) {
  throw new Error(`Unsupported version format: ${packageJson.version}`);
}

const nextVersion = `${versionParts[0]}.${versionParts[1]}.${versionParts[2] + 1}`;
packageJson.version = nextVersion;
await writeFile(packageJsonPath, `${JSON.stringify(packageJson, null, 2)}\n`, 'utf8');

try {
  const packageLock = JSON.parse(await readFile(packageLockPath, 'utf8'));
  packageLock.version = nextVersion;
  if (packageLock.packages?.['']) {
    packageLock.packages[''].version = nextVersion;
  }
  await writeFile(packageLockPath, `${JSON.stringify(packageLock, null, 2)}\n`, 'utf8');
} catch (error) {
  throw new Error(`Failed to update package-lock.json: ${String(error)}`);
}

console.log(nextVersion);
