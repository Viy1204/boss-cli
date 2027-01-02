import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { execFile, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ssh2 from 'ssh2'
import {
  buildRemoteCommand,
  shEscape,
  validateContainerName,
} from '../scripts/deploy.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const deployScript = path.join(repoRoot, 'scripts', 'deploy.mjs')

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'boss-cli-deploy-test-'))
}

function createDeployConfig(dir, port, extra = '') {
  const configPath = path.join(dir, '.env.deploy')
  fs.writeFileSync(
    configPath,
    [
      'DOCKER_REGISTRY=registry.example.invalid/ns',
      'DOCKER_USERNAME=test-user',
      'DOCKER_PASSWORD=test-pass',
      'SSH_HOST=127.0.0.1',
      `SSH_PORT=${port}`,
      'SSH_USERNAME=deploy',
      'SSH_PASSWORD=secret',
      extra,
    ]
      .filter(Boolean)
      .join('\n') + '\n',
    'utf8',
  )
  return configPath
}

function createStubDockerBin(dir, exitCode) {
  const binDir = path.join(dir, 'bin')
  fs.mkdirSync(binDir, { recursive: true })
  const dockerPath = path.join(binDir, 'docker')
  fs.writeFileSync(dockerPath, `#!/bin/sh\nexit ${exitCode}\n`, { mode: 0o755 })
  return binDir
}

function startLocalSshServer(onExec) {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
  })
  let connections = 0
  const server = new ssh2.Server({ hostKeys: [privateKey] }, (client) => {
    connections += 1
    client.on('authentication', (ctx) => ctx.accept())
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept()
        session.on('exec', (acceptExec, _reject, info) => {
          const stream = acceptExec()
          onExec(info.command, stream)
        })
      })
    })
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      resolve({
        port: address.port,
        getConnections: () => connections,
        close: () => new Promise((done) => server.close(() => done())),
      })
    })
  })
}

test('validateContainerName accepts valid Docker container names', () => {
  for (const name of [
    'boss-cli-landing',
    'landing_v1.2',
    'a',
    '0',
    'App-Name_01.prod',
  ]) {
    assert.equal(validateContainerName(name), name)
  }
})

test('validateContainerName rejects invalid names and shell metacharacters', () => {
  for (const invalid of [
    '',
    ' ',
    '-leading-dash',
    '.leading-dot',
    '_leading-underscore',
    'boss cli',
    'app/sub',
    'app" || touch canary #',
    'app$(echo x)',
    'app`id`',
    'app;id',
    "app'id",
    'app\nid',
  ]) {
    assert.throws(() => validateContainerName(invalid), /Invalid container name/)
  }
})

test('buildRemoteCommand escapes containerName and all dynamic values', () => {
  const payload = 'app" || touch canary #'
  const cmd = buildRemoteCommand({
    skipImageUpdate: false,
    dockerPasswordB64: 'dGVzdA==',
    registryLoginHost: 'registry.example.invalid',
    dockerUsername: 'user$name',
    imageRef: 'registry.example.invalid/ns/img:latest',
    containerName: payload,
    frontendHostPort: '38522',
    containerTz: 'Asia/Shanghai',
  })
  assert.ok(!cmd.includes(`echo "[deploy]`))
  assert.ok(cmd.includes(`--name ${shEscape(payload)}`))
  assert.ok(cmd.includes(`docker rm -f ${shEscape(payload)}`))
  assert.ok(cmd.includes(`printf '[deploy] 容器已启动: %s\\n' ${shEscape(payload)}`))
  assert.ok(cmd.includes(`-u ${shEscape('user$name')}`))
  assert.ok(cmd.includes(`-e TZ=${shEscape('Asia/Shanghai')}`))
})

test(
  'buildRemoteCommand neutralizes shell metacharacters under bash -lc',
  { skip: process.platform === 'win32' },
  () => {
    const tmpDir = makeTempDir()
    try {
      const canary1 = path.join(tmpDir, 'canary-quote')
      const canary2 = path.join(tmpDir, 'canary-subst')
      const binDir = createStubDockerBin(tmpDir, 125)
      const env = { ...process.env, PATH: `${binDir}:${process.env.PATH}` }

      for (const [containerName, canary] of [
        [`boss-cli-test" || touch ${canary1} #`, canary1],
        [`app$(touch ${canary2})`, canary2],
      ]) {
        const remoteCommand = buildRemoteCommand({
          skipImageUpdate: true,
          dockerPasswordB64: '',
          registryLoginHost: 'registry.example.invalid',
          dockerUsername: 'test-user',
          imageRef: 'registry.example.invalid/ns/boss-cli-landing:latest',
          containerName,
          frontendHostPort: '38522',
        })
        const result = spawnSync('bash', ['-lc', remoteCommand], {
          encoding: 'utf8',
          env,
        })
        assert.equal(result.status, 125)
        assert.equal(fs.existsSync(canary), false)
      }

      const okBinDir = createStubDockerBin(path.join(tmpDir, 'ok'), 0)
      const okCmd = buildRemoteCommand({
        skipImageUpdate: true,
        dockerPasswordB64: '',
        registryLoginHost: 'registry.example.invalid',
        dockerUsername: 'test-user',
        imageRef: 'registry.example.invalid/ns/boss-cli-landing:latest',
        containerName: 'landing_v1.2',
        frontendHostPort: '38522',
      })
      const okResult = spawnSync('bash', ['-lc', okCmd], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${okBinDir}:${process.env.PATH}` },
      })
      assert.equal(okResult.status, 0)
      assert.match(okResult.stdout, /\[deploy\] 容器已启动: landing_v1\.2\n/)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  },
)

test('deploy CLI rejects malicious --container and DEPLOY_CONTAINER_NAME before SSH', async () => {
  const tmpDir = makeTempDir()
  const canary = path.join(tmpDir, 'canary')
  const server = await startLocalSshServer((_command, stream) => {
    stream.exit(0)
    stream.end()
  })
  try {
    const configPath = createDeployConfig(tmpDir, server.port)
    const malicious = `boss-cli-test" || touch ${canary} #`
    const cliResult = spawnSync(
      process.execPath,
      [
        deployScript,
        '--no-image-update',
        '--config',
        configPath,
        '--container',
        malicious,
      ],
      { cwd: repoRoot, encoding: 'utf8' },
    )
    assert.equal(cliResult.status, 1)
    assert.match(cliResult.stderr, /Invalid container name/)
    assert.equal(server.getConnections(), 0)
    assert.equal(fs.existsSync(canary), false)

    const envConfigPath = createDeployConfig(
      tmpDir,
      server.port,
      `DEPLOY_CONTAINER_NAME=${malicious}`,
    )
    const envResult = spawnSync(
      process.execPath,
      [deployScript, '--no-image-update', '--config', envConfigPath],
      { cwd: repoRoot, encoding: 'utf8' },
    )
    assert.equal(envResult.status, 1)
    assert.match(envResult.stderr, /Invalid container name/)
    assert.equal(server.getConnections(), 0)
    assert.equal(fs.existsSync(canary), false)
  } finally {
    await server.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('deploy CLI runs valid containerName over local SSH and logs status line', async () => {
  const tmpDir = makeTempDir()
  let receivedCommand = ''
  const binDir = process.platform === 'win32' ? null : createStubDockerBin(tmpDir, 0)
  const server = await startLocalSshServer((command, stream) => {
    receivedCommand = command
    if (process.platform === 'win32') {
      stream.write('[deploy] 容器已启动: landing_v1.2\n')
      stream.exit(0)
      stream.end()
      return
    }
    const env = { ...process.env, PATH: `${binDir}:${process.env.PATH}` }
    const child = execFile('sh', ['-c', command], { env }, (error) => {
      const exitCode = error && typeof error.code === 'number' ? error.code : error ? 1 : 0
      stream.exit(exitCode)
      stream.end()
    })
    child.stdout.on('data', (chunk) => stream.write(chunk))
    child.stderr.on('data', (chunk) => stream.stderr.write(chunk))
  })
  try {
    const configPath = createDeployConfig(tmpDir, server.port)
    const result = await new Promise((resolve, reject) => {
      execFile(
        process.execPath,
        [
          deployScript,
          '--no-image-update',
          '--config',
          configPath,
          '--container',
          'landing_v1.2',
        ],
        { cwd: repoRoot, encoding: 'utf8' },
        (error, stdout, stderr) => {
          if (error && typeof error.code !== 'number') {
            reject(error)
            return
          }
          resolve({
            status: error ? error.code : 0,
            stdout,
            stderr,
          })
        },
      )
    })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(server.getConnections(), 1)
    assert.ok(receivedCommand.startsWith('bash -lc '))
    assert.match(result.stdout, /\[deploy\] 容器已启动: landing_v1\.2/)
  } finally {
    await server.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})
