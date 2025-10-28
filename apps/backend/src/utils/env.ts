import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ENV_CACHE_KEY = Symbol.for('backend.env.loaded');

export function loadEnv(fileName = '.env'): void {
  if ((global as unknown as Record<symbol, boolean>)[ENV_CACHE_KEY]) {
    return;
  }

  const envPath = resolve(process.cwd(), fileName);
  if (!existsSync(envPath)) {
    (global as unknown as Record<symbol, boolean>)[ENV_CACHE_KEY] = true;
    return;
  }

  const lines = readFileSync(envPath, 'utf-8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }

    const separatorIndex = line.indexOf('=');
    if (separatorIndex === -1) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    const value = line.slice(separatorIndex + 1).trim();
    if (!key || key.startsWith('#')) {
      continue;
    }

    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }

  (global as unknown as Record<symbol, boolean>)[ENV_CACHE_KEY] = true;
}
