import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileGlobs } from '../src/glob.ts';

test('compileGlobs matches root and nested paths', () => {
  const match = compileGlobs([
    '**/CODEOWNERS',
    '**/package.json',
    '**/*.test.*',
    '.github/**',
    '**/tests/**',
    '**/requirements*.txt',
  ]);

  assert.equal(match('CODEOWNERS'), true);
  assert.equal(match('.github/CODEOWNERS'), true);
  assert.equal(match('packages/a/package.json'), true);
  assert.equal(match('package.json'), true);
  assert.equal(match('a.test.ts'), true);
  assert.equal(match('src/foo/a.test.ts'), true);
  assert.equal(match('.github/workflows/ci.yml'), true);
  assert.equal(match('tests/a.ts'), true);
  assert.equal(match('src/tests/a.ts'), true);
  assert.equal(match('requirements.txt'), true);
  assert.equal(match('reqs/requirements-dev.txt'), true);
});

test('compileGlobs rejects non-matching paths', () => {
  const match = compileGlobs(['.github/**', '**/CODEOWNERS']);
  assert.equal(match('.github'), false);
  assert.equal(match('xCODEOWNERS'), false);
  assert.equal(match('src/app.ts'), false);
});

test('compileGlobs supports fallback patterns with brackets and braces', () => {
  const match = compileGlobs(['src/[ab].ts', 'src/{c,d}.ts']);
  assert.equal(match('src/a.ts'), true);
  assert.equal(match('src/b.ts'), true);
  assert.equal(match('src/c.ts'), true);
  assert.equal(match('src/d.ts'), true);
  assert.equal(match('src/e.ts'), false);
});

test('compileGlobs handles empty list', () => {
  const match = compileGlobs([]);
  assert.equal(match('anything.ts'), false);
});
