// B-21: run every test file in tests/ and fail if any fails.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const files = readdirSync(dir).filter(f => f.endsWith('.test.mjs')).sort();
const failed = [];
for (const file of files) {
  const result = spawnSync(process.execPath, [path.join(dir, file)], {
    stdio: 'inherit',
    env: { ...process.env, OTP_MIN_RESPONSE_MS: process.env.OTP_MIN_RESPONSE_MS ?? '0' },
  });
  if (result.status !== 0) failed.push(file);
}
console.log(`\n${files.length - failed.length}/${files.length} test files passed`);
if (failed.length) {
  console.error(`Failed: ${failed.join(', ')}`);
  process.exit(1);
}
