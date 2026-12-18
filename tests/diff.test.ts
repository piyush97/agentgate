import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHunks, parseMultiFilePatch } from '../src/diff.ts';
import type { FileDiff } from '../src/types.ts';

test('tracks old and new line numbers per hunk', () => {
  const patch = [
    'diff --git a/a.ts b/a.ts', '--- a/a.ts', '+++ b/a.ts',
    '@@ -3,2 +3 @@', '-  expect(x).toBe(1);', '-  expect(y).toBe(2);', '+  expect(x).toBeTruthy();',
    '@@ -10,0 +10,1 @@', '+it.skip("slow", () => {});',
  ].join('\n');
  assert.deepEqual(parseHunks(patch), {
    binary: false,
    removed: [{ line: 3, text: '  expect(x).toBe(1);' }, { line: 4, text: '  expect(y).toBe(2);' }],
    added: [{ line: 3, text: '  expect(x).toBeTruthy();' }, { line: 10, text: 'it.skip("slow", () => {});' }],
  });
});

test('ignores "\\ No newline at end of file" markers', () => {
  const patch = ['--- a/x', '+++ b/x', '@@ -1 +1 @@', '-a', '\\ No newline at end of file', '+b', '\\ No newline at end of file'].join('\n');
  const r = parseHunks(patch);
  assert.deepEqual(r.removed, [{ line: 1, text: 'a' }]);
  assert.deepEqual(r.added, [{ line: 1, text: 'b' }]);
});

test('flags binary patches with no lines', () => {
  assert.deepEqual(parseHunks('Binary files a/logo.png and b/logo.png differ\n'), { binary: true, added: [], removed: [] });
});

test('"---"/"+++" content lines inside a hunk are content, not headers', () => {
  const patch = ['--- a/x.md', '+++ b/x.md', '@@ -1 +1,2 @@', '-old', '+++ not a header', '+--- also content'].join('\n');
  assert.equal(parseHunks(patch).added.length, 2);
});

test('parseMultiFilePatch populates added, removed, binary, renamed, empty, and C-quoted paths', () => {
  const files: FileDiff[] = [
    { path: 'src/a.ts', oldPath: null, status: 'modified', binary: false, added: [], removed: [] },
    { path: 'logo.png', oldPath: null, status: 'added', binary: false, added: [], removed: [] },
    { path: 'empty.txt', oldPath: null, status: 'added', binary: false, added: [], removed: [] },
    { path: 'new name.ts', oldPath: 'old name.ts', status: 'renamed', binary: false, added: [], removed: [] },
    { path: 'weird"quote\t.ts', oldPath: null, status: 'added', binary: false, added: [], removed: [] },
  ];
  const patch = [
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -1 +1,2 @@',
    '-const a = 1;',
    '+const a = 2;',
    '+--- marker inside hunk',
    'diff --git a/logo.png b/logo.png',
    'new file mode 100644',
    'Binary files /dev/null and b/logo.png differ',
    'diff --git a/empty.txt b/empty.txt',
    'new file mode 100644',
    'diff --git a/old name.ts b/new name.ts',
    'similarity index 90%',
    'rename from old name.ts',
    'rename to new name.ts',
    '@@ -1,0 +1,1 @@',
    '+export const renamed = true;',
    'diff --git "a/weird\\"quote\\t.ts" "b/weird\\"quote\\t.ts"',
    'new file mode 100644',
    '@@ -0,0 +1 @@',
    '+export const q = 1;',
  ].join('\n');

  parseMultiFilePatch(patch, files);

  assert.deepEqual(files[0]!.removed, [{ line: 1, text: 'const a = 1;' }]);
  assert.deepEqual(files[0]!.added, [
    { line: 1, text: 'const a = 2;' },
    { line: 2, text: '--- marker inside hunk' },
  ]);
  assert.equal(files[1]!.binary, true);
  assert.deepEqual(files[1]!.added, []);
  assert.equal(files[2]!.binary, false);
  assert.deepEqual(files[2]!.added, []);
  assert.deepEqual(files[3]!.added, [{ line: 1, text: 'export const renamed = true;' }]);
  assert.deepEqual(files[4]!.added, [{ line: 1, text: 'export const q = 1;' }]);
});
