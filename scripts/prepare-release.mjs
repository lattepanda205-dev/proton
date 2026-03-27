import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stagedAppDir = path.join(root, '.packaged-app');

const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));

await rm(stagedAppDir, { recursive: true, force: true });
await mkdir(stagedAppDir, { recursive: true });
await cp(path.join(root, 'out'), path.join(stagedAppDir, 'out'), { recursive: true });
await cp(path.join(root, 'README.md'), path.join(stagedAppDir, 'README.md'));
await cp(path.join(root, 'LICENSE'), path.join(stagedAppDir, 'LICENSE'));

const runtimePackage = {
  name: packageJson.name,
  productName: packageJson.productName,
  version: packageJson.version,
  description: packageJson.description,
  author: packageJson.author,
  license: packageJson.license,
  main: packageJson.main,
  type: packageJson.type,
  packageManager: `pnpm@${String(packageJson.devDependencies.pnpm).replace(/^[^0-9]*/, '')}`,
};

await writeFile(path.join(stagedAppDir, 'package.json'), `${JSON.stringify(runtimePackage, null, 2)}\n`, 'utf8');
