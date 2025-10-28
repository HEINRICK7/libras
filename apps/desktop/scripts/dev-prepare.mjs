import { access, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const baseDir = join(__dirname, '..');

const createStub = (targetRelative) => `// Arquivo gerado para desenvolvimento: aguarda bundle em out/${targetRelative.split('/')[0]}.
const { access } = require('fs/promises');
const { setTimeout: delay } = require('timers/promises');
const { join } = require('path');
const target = join(__dirname, '../../out/${targetRelative}');

(async () => {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      await access(target);
      module.exports = require(target);
      return;
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
      await delay(100);
    }
  }

  throw new Error('Bundle ${targetRelative} não encontrado após aguardar 5s.');
})();
`;

async function ensureStub(relativePath, targetImport) {
  const filePath = join(baseDir, relativePath);
  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true });
  await writeFile(filePath, createStub(targetImport));
}

await Promise.all([
  ensureStub('dist/main/index.js', 'main/index.js'),
  ensureStub('dist/preload/index.js', 'preload/index.mjs')
]);
