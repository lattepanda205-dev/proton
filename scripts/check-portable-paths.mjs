import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INCLUDE_ROOTS = ['src', 'scripts', 'tests', 'build'];
const INCLUDE_FILES = ['README.md', 'builder.config.json', 'package.json', 'electron.vite.config.ts', 'tsconfig.json'];
const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.json',
  '.md',
  '.html',
  '.css',
  '.svg',
  '.yml',
  '.yaml',
  '.txt',
]);

const BLOCKED_PATTERNS = [
  { label: 'Windows absolute path', regex: /\b[A-Z]:\\/i },
  { label: 'Windows file URL', regex: /file:\/\/\/[A-Z]:\//i },
  { label: 'macOS user path', regex: /\/Users\// },
];

async function walk(directory, collector) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await walk(fullPath, collector);
      continue;
    }
    if (!TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      continue;
    }
    collector.push(fullPath);
  }
}

async function main() {
  const files = [];
  for (const folder of INCLUDE_ROOTS) {
    await walk(path.join(ROOT, folder), files);
  }

  for (const file of INCLUDE_FILES) {
    files.push(path.join(ROOT, file));
  }

  const failures = [];
  for (const filePath of files) {
    const content = await readFile(filePath, 'utf8');
    const lines = content.split(/\r?\n/);
    lines.forEach((line, index) => {
      for (const pattern of BLOCKED_PATTERNS) {
        if (pattern.regex.test(line)) {
          failures.push(`${path.relative(ROOT, filePath)}:${index + 1} ${pattern.label}: ${line.trim()}`);
        }
      }
    });
  }

  if (failures.length > 0) {
    console.error('Found non-portable local paths:\n');
    failures.forEach((failure) => console.error(failure));
    process.exitCode = 1;
    return;
  }

  console.log('Portable path check passed.');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
