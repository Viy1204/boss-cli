import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ssh2 from 'ssh2'
import {
  buildSshConnectOptions,
  createHostKeyVerifier,
  isRetryableSshError,
  loadKnownHostsDigests,
  parseHostKeyFingerprint,
  resolveHostKeyPolicy,
} from '../scripts/deploy.mjs'

const { Server, utils: sshUtils } = ssh2
const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const deployScript = fileURLToPath(new URL('../scripts/deploy.mjs', import.meta.url))

function generateRsaHostKey() {
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
  })
  const parsed = sshUtils.parseKey(privateKey)
  assert.ok(!(parsed instanceof Error), 'expected valid parsed RSA key')
  const pubBlob = parsed.getPublicSSH()
  const sha256 = crypto.createHash('sha256').update(pubBlob).digest()
  return {
    privateKey,
    keyType: parsed.type,
    pubBase64: pubBlob.toString('base64'),
    sha256Hex: sha256.toString('hex'),
    sha256OpenSsh: `SHA256:${sha256.toString('base64').replace(/=+$/, '')}`,
  }
}

function generateEd25519HostKey() {
  const { private: privateKey } = sshUtils.generateKeyPairSync('ed25519')
  const parsed = sshUtils.parseKey(privateKey)
  assert.ok(!(parsed instanceof Error), 'expected valid parsed Ed25519 key')
  const pubBlob = parsed.getPublicSSH()
  const sha256 = crypto.createHash('sha256').update(pubBlob).digest()
  return {
    privateKey,
    keyType: parsed.type,
    pubBase64: pubBlob.toString('base64'),
    sha256Hex: sha256.toString('hex'),
    sha256OpenSsh: `SHA256:${sha256.toString('base64').replace(/=+$/, '')}`,
  }
}

function hashKnownHostEntry(hostPattern) {
  const salt = crypto.randomBytes(20)
  const hmac = crypto.createHmac('sha1', salt).update(hostPattern, 'utf8').digest()
  return `|1|${salt.toString('base64')}|${hmac.toString('base64')}`
}

async function startMockSshServer(t, hostKeys) {
  const state = {
    connections: 0,
    capturedPassword: null,
    executedCommands: [],
  }
  const server = new Server({ hostKeys }, (client) => {
    state.connections += 1
    client.on('error', () => {})
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password') {
        state.capturedPassword = ctx.password
        ctx.accept()
        return
      }
      ctx.reject(['password'])
    })
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept()
        session.on('exec', (acceptExec, _rejectExec, info) => {
          state.executedCommands.push(info.command)
          const stream = acceptExec()
          stream.write('ok\n')
          stream.exit(0)
          stream.end()
        })
      })
    })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject)
      resolve()
    })
  })
  t.after(async () => {
    await new Promise((resolve) => server.close(() => resolve()))
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return { port: address.port, state }
}

function writeDeployConfig(dir, port, extraLines = []) {
  const configPath = join(dir, '.env.deploy.test')
  const lines = [
    'DOCKER_REGISTRY=registry.example.com/ns',
    'DOCKER_USERNAME=tester',
    'DOCKER_PASSWORD=super-secret-docker-pass',
    'SSH_HOST=127.0.0.1',
    `SSH_PORT=${port}`,
    'SSH_USERNAME=root',
    'SSH_PASSWORD=super-secret-ssh-pass',
    ...extraLines,
  ]
  writeFileSync(configPath, `${lines.join('\n')}\n`, 'utf8')
  return configPath
}

function runDeployCli(configPath, homeDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [deployScript, '--config', configPath, '--no-image-update'],
      {
        cwd: repoRoot,
        env: { ...process.env, HOME: homeDir, USERPROFILE: homeDir },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8')
    })
    child.on('error', reject)
    child.on('exit', (code, signal) => {
      resolve({ code, signal, stdout, stderr })
    })
  })
}

test('deploy.mjs rejects unknown host key without transmitting SSH_PASSWORD and does not retry', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'boss-cli-deploy-mitm-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  const serverKey = generateRsaHostKey()
  const wrongKey = generateRsaHostKey()
  const { port, state } = await startMockSshServer(t, [serverKey.privateKey])

  const configPath = writeDeployConfig(dir, port, [
    `SSH_HOST_KEY_SHA256=${wrongKey.sha256OpenSsh}`,
  ])
  const result = await runDeployCli(configPath, dir)

  assert.notEqual(result.code, 0, 'expected non-zero exit code on host key mismatch')
  assert.equal(state.capturedPassword, null, 'SSH_PASSWORD must never be sent to an untrusted host')
  assert.equal(state.executedCommands.length, 0)
  assert.match(result.stderr, /verification failed|Host denied/i)
  assert.doesNotMatch(result.stderr + result.stdout, /Retrying in/i)
})

test('deploy.mjs fails fast when neither SSH_HOST_KEY_SHA256 nor matching known_hosts is configured', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'boss-cli-deploy-missing-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  const serverKey = generateRsaHostKey()
  const { port, state } = await startMockSshServer(t, [serverKey.privateKey])

  const configPath = writeDeployConfig(dir, port)
  const result = await runDeployCli(configPath, dir)

  assert.notEqual(result.code, 0)
  assert.equal(state.connections, 0)
  assert.equal(state.capturedPassword, null)
  assert.match(result.stderr, /SSH host key verification is required/i)
})

test('deploy.mjs succeeds with matching pinned SSH_HOST_KEY_SHA256 in OpenSSH and hex formats', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'boss-cli-deploy-pin-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  const serverKey = generateRsaHostKey()
  const { port, state } = await startMockSshServer(t, [serverKey.privateKey])

  for (const fingerprint of [serverKey.sha256OpenSsh, serverKey.sha256Hex]) {
    state.capturedPassword = null
    state.executedCommands.length = 0
    const configPath = writeDeployConfig(dir, port, [`SSH_HOST_KEY_SHA256=${fingerprint}`])
    const result = await runDeployCli(configPath, dir)

    assert.equal(result.code, 0, result.stderr)
    assert.equal(state.capturedPassword, 'super-secret-ssh-pass')
    assert.equal(state.executedCommands.length, 1)
  }
})

test('deploy.mjs verifies host key via SSH_KNOWN_HOSTS with non-default port and multiple key types', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'boss-cli-deploy-known-hosts-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  const rsaKey = generateRsaHostKey()
  const edKey = generateEd25519HostKey()
  const wrongKey = generateRsaHostKey()
  const { port, state } = await startMockSshServer(t, [rsaKey.privateKey])

  const knownHostsPath = join(dir, 'known_hosts')
  writeFileSync(
    knownHostsPath,
    [
      `[127.0.0.1]:${port} ${edKey.keyType} ${edKey.pubBase64}`,
      `[127.0.0.1]:${port} ${rsaKey.keyType} ${rsaKey.pubBase64}`,
    ].join('\n') + '\n',
    'utf8',
  )

  const okConfig = writeDeployConfig(dir, port, [`SSH_KNOWN_HOSTS=${knownHostsPath}`])
  const okResult = await runDeployCli(okConfig, dir)
  assert.equal(okResult.code, 0, okResult.stderr)
  assert.equal(state.capturedPassword, 'super-secret-ssh-pass')

  const badKnownHostsPath = join(dir, 'known_hosts_wrong')
  writeFileSync(
    badKnownHostsPath,
    [
      `[127.0.0.1]:${port} ${edKey.keyType} ${edKey.pubBase64}`,
      `[127.0.0.1]:${port} ${wrongKey.keyType} ${wrongKey.pubBase64}`,
    ].join('\n') + '\n',
    'utf8',
  )
  state.capturedPassword = null
  const badConfig = writeDeployConfig(dir, port, [`SSH_KNOWN_HOSTS=${badKnownHostsPath}`])
  const badResult = await runDeployCli(badConfig, dir)
  assert.notEqual(badResult.code, 0)
  assert.equal(state.capturedPassword, null)
})

test('deploy.mjs uses default ~/.ssh/known_hosts with hashed hostname entries', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'boss-cli-deploy-hashed-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  const serverKey = generateRsaHostKey()
  const { port, state } = await startMockSshServer(t, [serverKey.privateKey])

  const sshDir = join(dir, '.ssh')
  mkdirSync(sshDir, { recursive: true })
  const hashedHost = hashKnownHostEntry(`[127.0.0.1]:${port}`)
  writeFileSync(
    join(sshDir, 'known_hosts'),
    `${hashedHost} ${serverKey.keyType} ${serverKey.pubBase64}\n`,
    'utf8',
  )

  const configPath = writeDeployConfig(dir, port)
  const result = await runDeployCli(configPath, dir)
  assert.equal(result.code, 0, result.stderr)
  assert.equal(state.capturedPassword, 'super-secret-ssh-pass')
})

test('host key parser, known_hosts matcher, verifier, and retry classifier handle edge cases', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'boss-cli-deploy-unit-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  const keyA = generateRsaHostKey()
  const keyB = generateEd25519HostKey()

  const colonHex = keyA.sha256Hex.match(/.{2}/g).join(':')
  assert.deepEqual(parseHostKeyFingerprint(keyA.sha256OpenSsh), Buffer.from(keyA.sha256Hex, 'hex'))
  assert.deepEqual(parseHostKeyFingerprint(keyA.sha256Hex), Buffer.from(keyA.sha256Hex, 'hex'))
  assert.deepEqual(parseHostKeyFingerprint(`SHA256:${colonHex}`), Buffer.from(keyA.sha256Hex, 'hex'))
  assert.throws(() => parseHostKeyFingerprint('not-a-valid-fingerprint'), /Invalid SSH_HOST_KEY_SHA256/)

  const knownHostsPath = join(dir, 'known_hosts')
  writeFileSync(
    knownHostsPath,
    [
      '# comment line',
      `example.com ${keyA.keyType} ${keyA.pubBase64}`,
      `[example.com]:2222 ${keyB.keyType} ${keyB.pubBase64}`,
      `@revoked [revoked.example.com]:22 ${keyA.keyType} ${keyA.pubBase64}`,
      `revoked.example.com ${keyA.keyType} ${keyA.pubBase64}`,
      `@cert-authority *.example.com ${keyB.keyType} ${keyB.pubBase64}`,
      `*.corp.example,!blocked.corp.example ${keyA.keyType} ${keyA.pubBase64}`,
      `broken.example.com ssh-rsa !!!not-base64!!!`,
    ].join('\n') + '\n',
    'utf8',
  )

  const port22 = loadKnownHostsDigests(knownHostsPath, 'example.com', 22)
  assert.equal(port22.allowedDigests.length, 1)
  assert.equal(createHostKeyVerifier(port22)(keyA.sha256Hex), true)
  assert.equal(createHostKeyVerifier(port22)(keyB.sha256Hex), false)

  const port2222 = loadKnownHostsDigests(knownHostsPath, 'example.com', 2222)
  assert.equal(port2222.allowedDigests.length, 1)
  assert.equal(createHostKeyVerifier(port2222)(keyB.sha256Hex), true)
  assert.equal(createHostKeyVerifier(port2222)(keyA.sha256Hex), false)

  const revoked = loadKnownHostsDigests(knownHostsPath, 'revoked.example.com', 22)
  assert.equal(createHostKeyVerifier(revoked)(keyA.sha256Hex), false)

  const negated = loadKnownHostsDigests(knownHostsPath, 'blocked.corp.example', 22)
  assert.equal(negated.allowedDigests.length, 0)

  const allowedWildcard = loadKnownHostsDigests(knownHostsPath, 'app.corp.example', 22)
  assert.equal(createHostKeyVerifier(allowedWildcard)(keyA.sha256Hex), true)

  assert.throws(
    () => resolveHostKeyPolicy({ sshHost: 'broken.example.com', sshPort: 22, sshKnownHosts: knownHostsPath }),
    /No trusted SSH host key found/,
  )

  const defaultOpts = buildSshConnectOptions({
    sshHost: '127.0.0.1',
    sshPort: 22,
    sshUser: 'root',
    sshPassword: 'pw',
  })
  assert.equal(defaultOpts.hostHash, 'sha256')
  assert.equal(typeof defaultOpts.hostVerifier, 'function')
  assert.equal(defaultOpts.hostVerifier(keyA.sha256Hex), false)

  assert.equal(isRetryableSshError(new Error('Handshake failed: Host denied (verification failed)')), false)
  assert.equal(isRetryableSshError(new Error('SSH host key verification failed')), false)
  assert.equal(isRetryableSshError(new Error('read ECONNRESET')), true)
  assert.equal(isRetryableSshError(new Error('connect ETIMEDOUT')), true)
})
