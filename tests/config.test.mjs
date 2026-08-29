import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULTS, resolveConfig, resolveSound } from '../lib/index.js';

test('resolveConfig returns defaults for missing settings', () => {
  assert.deepEqual(resolveConfig(undefined), DEFAULTS);
});

test('resolveConfig normalizes strings and clamps numeric settings', () => {
  const config = resolveConfig({
    enabled: false,
    soundCompleted: '  Ping  ',
    approvalDebounceMs: 900_000,
    volume: -2,
  });

  assert.equal(config.enabled, false);
  assert.equal(config.soundCompleted, 'Ping');
  assert.equal(config.approvalDebounceMs, 600_000);
  assert.equal(config.volume, 0);
});

test('resolveConfig rejects invalid wire values in favor of defaults', () => {
  const config = resolveConfig({
    enabled: 'yes',
    volume: Number.NaN,
    soundError: '   ',
  });

  assert.equal(config.enabled, DEFAULTS.enabled);
  assert.equal(config.volume, DEFAULTS.volume);
  assert.equal(config.soundError, DEFAULTS.soundError);
});

test('resolveSound disables none, off, and missing absolute files', () => {
  assert.equal(resolveSound('none'), null);
  assert.equal(resolveSound(' OFF '), null);
  assert.equal(resolveSound('/definitely/not/a/real/audio-file.aiff'), null);
  assert.equal(resolveSound('/tmp'), null, 'directories and special files are not accepted as audio');
});

test(
  'resolveSound finds the default macOS Glass sound when available',
  { skip: process.platform !== 'darwin' },
  () => {
    assert.equal(resolveSound('Glass'), '/System/Library/Sounds/Glass.aiff');
  },
);
