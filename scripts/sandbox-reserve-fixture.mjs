// Test-only seed for a disposable JSON store. Never used by the running app.
import { spawnSync } from 'node:child_process';
import { isAbsolute, join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
export function seedSandboxReserve(dataDir, amountUsd) {
  const rel = relative(tmpdir(), dataDir);
  if (!dataDir || rel.startsWith('..') || isAbsolute(rel) || !rel) throw Error('Reserve fixtures require a disposable directory under the system temp folder');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const result = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { db, save } from './server/store.mjs'; db().bnplReserveUsd = ${JSON.stringify(String(amountUsd))}; save();`],
    { cwd: root, env: { ...process.env, PI_API_KEY: '', PI_STORE: 'json', PI_DATA_DIR: dataDir, DATABASE_URL: '', PI_DATABASE_URL: '' }, encoding: 'utf8' });
  if (result.status !== 0) throw Error(result.stderr || 'Failed to seed sandbox reserve');
}
