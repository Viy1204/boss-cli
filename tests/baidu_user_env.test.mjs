import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';

const MODULE_URL = pathToFileURL(resolve('dist/common/baidu_user_env.js')).href;

function runWriteCredentials(homeDir, apiKey, secretKey) {
  const script = `
    if (process.platform !== 'win32') process.umask(0o022);
    const { writeBaiduCredentialsToUserEnv } = await import(${JSON.stringify(MODULE_URL)});
    writeBaiduCredentialsToUserEnv(${JSON.stringify(apiKey)}, ${JSON.stringify(secretKey)});
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, HOME: homeDir, USERPROFILE: homeDir },
    encoding: 'utf8',
    timeout: 15_000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test('writeBaiduCredentialsToUserEnv creates ~/.boss-cli (0700) and .env (0600) under umask 0022', { skip: process.platform === 'win32' }, () => {
  const homeDir = mkdtempSync(join(tmpdir(), 'boss-cli-env-create-'));
  try {
    runWriteCredentials(homeDir, 'INERT_KEY', 'INERT_SECRET');
    const appHome = join(homeDir, '.boss-cli');
    const envPath = join(appHome, '.env');
    assert.equal(statSync(appHome).mode & 0o777, 0o700);
    assert.equal(statSync(envPath).mode & 0o777, 0o600);
  } finally {
    rmSync(homeDir, { recursive: true, force: true });
  }
});

test('writeBaiduCredentialsToUserEnv tightens an existing 0644 .env to 0600 and preserves other keys', { skip: process.platform === 'win32' }, () => {
  const homeDir = mkdtempSync(join(tmpdir(), 'boss-cli-env-chmod-'));
  try {
    const appHome = join(homeDir, '.boss-cli');
    const envPath = join(appHome, '.env');
    mkdirSync(appHome, { recursive: true, mode: 0o755 });
    writeFileSync(envPath, 'OTHER_KEY=keep_me\nBOSS_BAIDU_API_KEY=old\n', { encoding: 'utf8', mode: 0o644 });
    chmodSync(envPath, 0o644);
    assert.equal(statSync(envPath).mode & 0o777, 0o644);

    runWriteCredentials(homeDir, 'NEW_KEY', 'NEW_SECRET');
    assert.equal(statSync(envPath).mode & 0o777, 0o600);

    const parsed = dotenv.parse(readFileSync(envPath, 'utf8'));
    assert.equal(parsed.OTHER_KEY, 'keep_me');
    assert.equal(parsed.BOSS_BAIDU_API_KEY, 'NEW_KEY');
    assert.equal(parsed.BOSS_BAIDU_SECRET_KEY, 'NEW_SECRET');
  } finally {
    rmSync(homeDir, { recursive: true, force: true });
  }
});

test('writeBaiduCredentialsToUserEnv escapes carriage returns without writing raw 0x0d bytes', () => {
  const homeDir = mkdtempSync(join(tmpdir(), 'boss-cli-env-cr-'));
  try {
    const appHome = join(homeDir, '.boss-cli');
    const envPath = join(appHome, '.env');
    mkdirSync(appHome, { recursive: true });
    writeFileSync(envPath, 'EXISTING_VAR=preserved\n', 'utf8');

    const secretWithCr = 'INERT_SECRET\rEXTRA=1';
    runWriteCredentials(homeDir, 'INERT_KEY', secretWithCr);

    const raw = readFileSync(envPath);
    assert.equal(raw.includes(0x0d), false);

    const text = raw.toString('utf8');
    assert.match(text, /BOSS_BAIDU_SECRET_KEY="INERT_SECRET\\rEXTRA=1"/);

    const parsed = dotenv.parse(text);
    assert.equal(parsed.EXISTING_VAR, 'preserved');
    assert.equal(parsed.BOSS_BAIDU_API_KEY, 'INERT_KEY');
    assert.equal(parsed.BOSS_BAIDU_SECRET_KEY, secretWithCr);
    assert.equal(parsed.EXTRA, undefined);
  } finally {
    rmSync(homeDir, { recursive: true, force: true });
  }
});
