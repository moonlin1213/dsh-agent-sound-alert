import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const read = (name) => readFile(new URL(name, root), 'utf8');

test('bundle patch declares exactly one plugin insertion', async () => {
  const patch = await read('cordis.patch.yml');
  assert.equal((patch.match(/\bid:\s*agent-sound-alert\b/g) ?? []).length, 1);
  assert.equal((patch.match(/name:\s*['"]@dsh-external\/dsh-agent-sound-alert['"]/g) ?? []).length, 1);
  assert.doesNotMatch(patch, /disabled:\s*true/);
});

test('README requires removing dev injection before formal install', async () => {
  const readme = await read('README.md');
  assert.match(readme, /dev_uninject_plugin dsh-agent-sound-alert/);
  assert.match(readme, /super-injector\/registry\.json/);
  assert.match(readme, /--dump-config[\s\S]*does not prove/i);
  assert.match(readme, /already registered/);
  assert.match(readme, /plugin tree failed to load/);
});

test('local DSH backups are excluded from version control', async () => {
  const gitignore = await read('.gitignore');
  assert.match(gitignore, /web-package\.json\.bak-\*/);
  assert.match(gitignore, /web-cordis\.patch\.yml\.bak-\*/);
});

test('dependency lockfile contains no local absolute or parent-relative runtime paths', async () => {
  const lock = await read('package-lock.json');
  assert.doesNotMatch(lock, /\/Users\//);
  assert.doesNotMatch(lock, /Library\/Application Support\/DeepSeek Harness/);
  assert.doesNotMatch(lock, /\.\.\/\.\.\//);
});
