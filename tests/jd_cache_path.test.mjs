import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  cacheFileCandidates,
  isPathWithinDir,
  readCachedJobDetail,
  runListOpenPositions,
  stripControlChars,
  writeCachedJobDetail,
} from '../dist/toolset/jd.js';

async function withTempWorkspace(fn) {
  const baseDir = await mkdtemp(path.join(os.tmpdir(), 'boss-cli-jd-cache-'));
  const jdDir = path.join(baseDir, 'nested', 'jd');
  await mkdir(jdDir, { recursive: true });
  try {
    await fn({ baseDir, jdDir });
  } finally {
    await rm(baseDir, { recursive: true, force: true });
  }
}

test('isPathWithinDir enforces strict directory containment', () => {
  const root = path.resolve('/tmp/boss-jd-root');
  assert.equal(isPathWithinDir(root, path.join(root, 'job.md')), true);
  assert.equal(isPathWithinDir(root, path.join(root, 'sub', 'job.md')), true);
  assert.equal(isPathWithinDir(root, root), false);
  assert.equal(isPathWithinDir(root, path.resolve(root, '..')), false);
  assert.equal(isPathWithinDir(root, path.resolve(root, '../outside.md')), false);
  assert.equal(isPathWithinDir(root, `${root}-sibling/job.md`), false);
});

test('stripControlChars removes ASCII control characters and neutralizes bare dot segments', () => {
  assert.equal(stripControlChars('前端/React工程师'), '前端_React工程师');
  assert.equal(stripControlChars('C++/Go'), 'C++_Go');
  assert.equal(stripControlChars('foo\x00bar\x1fbaz\x7f'), 'foobarbaz');
  assert.equal(stripControlChars('.'), '_');
  assert.equal(stripControlChars('..'), '_');
  assert.equal(stripControlChars('\x00\x01'), '');
});

test('cacheFileCandidates confines traversal, absolute, and backslash inputs inside projectDir', async () => {
  await withTempWorkspace(async ({ baseDir, jdDir }) => {
    const inputs = [
      '../../outside-canary',
      '../outside-canary',
      path.join(baseDir, 'outside-canary'),
      '/tmp/outside-canary',
      '..\\..\\outside-canary',
      '.',
      '..',
      'foo\x00/../../outside',
    ];
    for (const input of inputs) {
      const candidates = cacheFileCandidates(jdDir, input);
      assert.ok(candidates.length > 0, `expected sanitized candidate for ${JSON.stringify(input)}`);
      for (const candidate of candidates) {
        assert.equal(isPathWithinDir(jdDir, candidate), true, `candidate escaped jdDir: ${candidate}`);
        assert.equal(path.dirname(candidate), path.resolve(jdDir));
      }
    }
    assert.deepEqual(cacheFileCandidates(jdDir, '\x00\x1f'), []);
  });
});

test('cacheFileCandidates preserves normal job titles including spaces and slashes', async () => {
  await withTempWorkspace(async ({ jdDir }) => {
    assert.deepEqual(cacheFileCandidates(jdDir, 'Senior Backend Engineer'), [
      path.resolve(jdDir, 'Senior Backend Engineer.md'),
    ]);
    assert.deepEqual(cacheFileCandidates(jdDir, 'C++/Go'), [
      path.resolve(jdDir, 'C++_Go.md'),
    ]);
    assert.deepEqual(cacheFileCandidates(jdDir, '前端/React工程师'), [
      path.resolve(jdDir, '前端_React工程师.md'),
    ]);
  });
});

test('readCachedJobDetail never reads outside canary files via traversal, absolute paths, backslashes, or symlinks', async () => {
  await withTempWorkspace(async ({ baseDir, jdDir }) => {
    const canaryPath = path.join(baseDir, 'outside-canary.md');
    const canaryContent = '# Secret Canary\nCANARY_OUTSIDE_JD_DIR_9f3a2c\n';
    await writeFile(canaryPath, canaryContent, 'utf8');

    assert.equal(await readCachedJobDetail(jdDir, '../../outside-canary'), null);
    assert.equal(await readCachedJobDetail(jdDir, path.join(baseDir, 'outside-canary')), null);
    assert.equal(await readCachedJobDetail(jdDir, '..\\..\\outside-canary'), null);

    const symlinkPath = path.join(jdDir, 'linked-canary.md');
    try {
      await symlink(canaryPath, symlinkPath);
    } catch (error) {
      if (process.platform === 'win32' && error && (error.code === 'EPERM' || error.code === 'EACCES')) {
        return;
      }
      throw error;
    }
    assert.equal(await readCachedJobDetail(jdDir, 'linked-canary'), null);
  });
});

test('runListOpenPositions hits cache inside projectDir for normal and slash-containing titles', async () => {
  await withTempWorkspace(async ({ jdDir }) => {
    await writeFile(path.join(jdDir, 'Senior Engineer.md'), '# Senior Engineer\n', 'utf8');
    await writeFile(path.join(jdDir, 'C++_Go.md'), '# C++/Go\n', 'utf8');
    await writeFile(path.join(jdDir, '前端_React工程师.md'), '# 前端/React工程师\n', 'utf8');

    assert.equal(
      await runListOpenPositions({ detail: true, detailName: 'Senior Engineer', projectDir: jdDir }),
      '# Senior Engineer\n',
    );
    assert.equal(
      await runListOpenPositions({ detail: true, detailName: 'C++/Go', projectDir: jdDir }),
      '# C++/Go\n',
    );
    assert.equal(
      await runListOpenPositions({ detail: true, detailName: '前端/React工程师', projectDir: jdDir }),
      '# 前端/React工程师\n',
    );
  });
});

test('writeCachedJobDetail writes inside projectDir and refuses symlinks or invalid titles', async () => {
  await withTempWorkspace(async ({ baseDir, jdDir }) => {
    const outPath = await writeCachedJobDetail(jdDir, '前端/React工程师', '# JD\n');
    assert.equal(outPath, path.resolve(jdDir, '前端_React工程师.md'));
    assert.equal(await readFile(outPath, 'utf8'), '# JD\n');

    await assert.rejects(writeCachedJobDetail(jdDir, '\x00\x01', '# Empty\n'), /无效的职位缓存路径/);

    const outsidePath = path.join(baseDir, 'outside-target.md');
    await writeFile(outsidePath, 'ORIGINAL', 'utf8');
    const symlinkPath = path.join(jdDir, 'symlink-write.md');
    try {
      await symlink(outsidePath, symlinkPath);
    } catch (error) {
      if (process.platform === 'win32' && error && (error.code === 'EPERM' || error.code === 'EACCES')) {
        return;
      }
      throw error;
    }
    await assert.rejects(
      writeCachedJobDetail(jdDir, 'symlink-write', 'OVERWRITTEN'),
      /符号链接/,
    );
    assert.equal(await readFile(outsidePath, 'utf8'), 'ORIGINAL');
  });
});
