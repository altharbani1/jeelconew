import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Guard: native confirm dialogs are banned in the app UI. Every
// confirmation goes through useConfirm() from components/AppFeedback.tsx
// (ConfirmProvider), which is the only file allowed to own the dialog.
const root = path.dirname(fileURLToPath(new URL('../package.json', import.meta.url)));

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

const NATIVE_CONFIRM = /\bwindow\s*\.\s*confirm\s*\(|(?<![\w$.])confirm\s*\(/;

test('no native confirm in components, contexts, or App.tsx', () => {
  const files = [
    ...sourceFiles(path.join(root, 'components')),
    ...sourceFiles(path.join(root, 'contexts')),
    path.join(root, 'App.tsx'),
  ].filter(file => path.relative(root, file) !== path.join('components', 'AppFeedback.tsx'));

  const offenders = [];
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
      if (NATIVE_CONFIRM.test(line)) {
        offenders.push(`${path.relative(root, file)}:${index + 1}: ${line.trim()}`);
      }
    });
  }

  assert.deepEqual(
    offenders,
    [],
    'Use useConfirm() from components/AppFeedback.tsx instead of native confirm:\n'
      + offenders.join('\n'),
  );
});

test('ConfirmProvider is mounted in App.tsx and AppFeedback exports useConfirm', () => {
  const app = readFileSync(path.join(root, 'App.tsx'), 'utf8');
  assert.match(app, /<ConfirmProvider>/);
  const feedback = readFileSync(path.join(root, 'components', 'AppFeedback.tsx'), 'utf8');
  assert.match(feedback, /export function useConfirm\(\)/);
  assert.match(feedback, /export const ConfirmProvider/);
});
