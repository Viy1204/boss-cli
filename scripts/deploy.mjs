#!/usr/bin/env node
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { Client } from 'ssh2'

function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`file not found: ${filePath}`)
  }
  const content = fs.readFileSync(filePath, 'utf8')
  const env = {}
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const idx = line.indexOf('=')
    if (idx <= 0) continue
    const key = line.slice(0, idx).trim()
    let value = line.slice(idx + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    env[key] = value
  }
  return env
}

function run(command, args, options = {}) {
  const { cwd, input, redactedArgs } = options
  const printableArgs = redactedArgs || args
  console.log(`> ${command} ${printableArgs.join(' ')}`)
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: ['pipe', 'inherit', 'inherit'],
      shell: false,
    })
    child.on('error', reject)
    child.on('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`${command} exited with code ${code ?? 'unknown'}`))
    })
    if (input != null) {
      child.stdin.write(input)
    }
    child.stdin.end()
  })
}

function shEscape(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`
}

function parseRegistryLoginHost(registry) {
  const host = String(registry || '').split('/')[0]?.trim()
  if (host) return host
  return 'docker.io'
}

function getArgValue(flag) {
  const idx = process.argv.indexOf(flag)
  if (idx === -1) return undefined
  return process.argv[idx + 1]
}

function hasFlag(flag) {
  return process.argv.includes(flag)
}

function isTruthy(value) {
  const normalized = String(value ?? '').trim().toLowerCase()
  return normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on'
}

function printHelp() {
  console.log(`Usage: npm run deploy -- [options]

Options:
  --config <path>       Deploy config file (default: .env.deploy)
  --tag <tag>           Image tag (default: latest or DOCKER_IMAGE_TAG)
  --image <name>        Image name without registry (default: boss-cli-landing)
  --container <name>    Remote container name (default: boss-cli-landing)
  --host-port <port>    Remote exposed port (default: 38522)
  --pull-base           Ask docker build to pull newer base images (FROM ...)
  --no-image-update     Skip local build/login/push and remote pull
  --dry-run             Print commands only, do not execute
  --help                Show help
`)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function expandHomePath(filePath) {
  if (filePath === '~') return os.homedir()
  if (filePath.startsWith('~/') || filePath.startsWith('~\\')) {
    return path.join(os.homedir(), filePath.slice(2))
  }
  return filePath
}

export function parseHostKeyFingerprint(value) {
  const raw = String(value ?? '').trim()
  if (!raw) {
    throw new Error('SSH_HOST_KEY_SHA256 cannot be empty')
  }
  const cleaned = raw.replace(/^sha256:/i, '')
  if (/^[0-9a-f]{64}$/i.test(cleaned)) {
    return Buffer.from(cleaned, 'hex')
  }
  if (/^([0-9a-f]{2}:){31}[0-9a-f]{2}$/i.test(cleaned)) {
    return Buffer.from(cleaned.replace(/:/g, ''), 'hex')
  }
  if (/^[A-Za-z0-9+/]{43}=?$/.test(cleaned)) {
    const padded = cleaned.length === 43 ? `${cleaned}=` : cleaned
    const decoded = Buffer.from(padded, 'base64')
    if (decoded.length === 32 && decoded.toString('base64') === padded) {
      return decoded
    }
  }
  throw new Error(
    `Invalid SSH_HOST_KEY_SHA256 format: expected SHA256:<base64> or 64-char hex digest`,
  )
}

function normalizeHostName(sshHost) {
  const trimmed = String(sshHost ?? '').trim().toLowerCase()
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function getKnownHostCandidates(sshHost, sshPort) {
  const host = normalizeHostName(sshHost)
  const port = Number(sshPort)
  if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
    return []
  }
  const bracketed = `[${host}]:${port}`
  if (port === 22) {
    return [host, bracketed]
  }
  return [bracketed]
}

function matchWildcardPattern(pattern, target) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  const regexSource = `^${escaped.replace(/\*/g, '.*').replace(/\?/g, '.')}$`
  return new RegExp(regexSource, 'i').test(target)
}

function matchHashedKnownHost(pattern, candidates) {
  const parts = pattern.split('|')
  if (parts.length !== 4 || parts[0] !== '' || parts[1] !== '1') {
    return false
  }
  const salt = Buffer.from(parts[2], 'base64')
  const expected = Buffer.from(parts[3], 'base64')
  if (salt.length === 0 || expected.length !== 20) {
    return false
  }
  if (salt.toString('base64').replace(/=+$/, '') !== parts[2].replace(/=+$/, '')) {
    return false
  }
  if (expected.toString('base64').replace(/=+$/, '') !== parts[3].replace(/=+$/, '')) {
    return false
  }
  for (const candidate of candidates) {
    const digest = crypto.createHmac('sha1', salt).update(candidate, 'utf8').digest()
    if (digest.length === expected.length && crypto.timingSafeEqual(digest, expected)) {
      return true
    }
  }
  return false
}

function matchKnownHostPatterns(patternList, sshHost, sshPort) {
  const candidates = getKnownHostCandidates(sshHost, sshPort)
  if (candidates.length === 0) return false
  let matched = false
  for (const rawPattern of patternList.split(',')) {
    const pattern = rawPattern.trim()
    if (!pattern) continue
    const negated = pattern.startsWith('!')
    const expr = negated ? pattern.slice(1) : pattern
    if (!expr) continue
    const isHit = expr.startsWith('|1|')
      ? matchHashedKnownHost(expr, candidates)
      : candidates.some((candidate) => matchWildcardPattern(expr, candidate))
    if (isHit) {
      if (negated) return false
      matched = true
    }
  }
  return matched
}

function decodeKnownHostKeyBlob(keyBase64) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(keyBase64) || keyBase64.length % 4 !== 0) {
    return null
  }
  const blob = Buffer.from(keyBase64, 'base64')
  if (blob.length === 0 || blob.toString('base64') !== keyBase64) {
    return null
  }
  return blob
}

export function loadKnownHostsDigests(filePath, sshHost, sshPort) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`known_hosts file not found: ${filePath}`)
  }
  const content = fs.readFileSync(filePath, 'utf8')
  const allowedDigests = []
  const revokedDigests = []
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const parts = line.split(/\s+/)
    let marker = ''
    let index = 0
    if (parts[0]?.startsWith('@')) {
      marker = parts[0].toLowerCase()
      index = 1
    }
    if (marker && marker !== '@revoked') continue
    if (parts.length - index < 3) continue
    const hostField = parts[index]
    const keyBase64 = parts[index + 2]
    if (!matchKnownHostPatterns(hostField, sshHost, sshPort)) continue
    const keyBlob = decodeKnownHostKeyBlob(keyBase64)
    if (!keyBlob) continue
    const digest = crypto.createHash('sha256').update(keyBlob).digest()
    if (marker === '@revoked') {
      revokedDigests.push(digest)
    } else {
      allowedDigests.push(digest)
    }
  }
  return { allowedDigests, revokedDigests }
}

export function createHostKeyVerifier({ allowedDigests = [], revokedDigests = [] } = {}) {
  const validAllowed = allowedDigests.filter((d) => Buffer.isBuffer(d) && d.length === 32)
  const validRevoked = revokedDigests.filter((d) => Buffer.isBuffer(d) && d.length === 32)
  return (presentedHash) => {
    try {
      if (validAllowed.length === 0) return false
      if (typeof presentedHash !== 'string' || !/^[0-9a-f]{64}$/i.test(presentedHash)) {
        return false
      }
      const actualDigest = Buffer.from(presentedHash, 'hex')
      if (actualDigest.length !== 32) return false
      for (const revoked of validRevoked) {
        if (crypto.timingSafeEqual(actualDigest, revoked)) return false
      }
      for (const expected of validAllowed) {
        if (crypto.timingSafeEqual(actualDigest, expected)) return true
      }
      return false
    } catch {
      return false
    }
  }
}

export function resolveHostKeyPolicy({
  sshHost,
  sshPort,
  sshHostKeySha256 = '',
  sshKnownHosts = '',
  repoRoot = process.cwd(),
}) {
  const pinnedRaw = String(sshHostKeySha256 || '').trim()
  if (pinnedRaw) {
    const digest = parseHostKeyFingerprint(pinnedRaw)
    return {
      source: 'pinned',
      description: 'pinned SSH_HOST_KEY_SHA256',
      allowedDigests: [digest],
      revokedDigests: [],
      hostVerifier: createHostKeyVerifier({ allowedDigests: [digest] }),
    }
  }

  const explicitKnownHosts = String(sshKnownHosts || '').trim()
  const defaultKnownHosts = path.join(os.homedir(), '.ssh', 'known_hosts')
  let knownHostsPath = ''

  if (explicitKnownHosts) {
    knownHostsPath = path.resolve(repoRoot, expandHomePath(explicitKnownHosts))
    if (!fs.existsSync(knownHostsPath)) {
      throw new Error(`SSH_KNOWN_HOSTS file not found: ${knownHostsPath}`)
    }
  } else if (fs.existsSync(defaultKnownHosts)) {
    knownHostsPath = defaultKnownHosts
  }

  if (!knownHostsPath) {
    throw new Error(
      `SSH host key verification is required: set SSH_HOST_KEY_SHA256 or SSH_KNOWN_HOSTS (or add ${sshHost}:${sshPort} to ${defaultKnownHosts})`,
    )
  }

  const { allowedDigests, revokedDigests } = loadKnownHostsDigests(knownHostsPath, sshHost, sshPort)
  if (allowedDigests.length === 0) {
    throw new Error(
      `No trusted SSH host key found for ${sshHost}:${sshPort} in ${knownHostsPath}; set SSH_HOST_KEY_SHA256 or add the host key to known_hosts`,
    )
  }

  return {
    source: 'known_hosts',
    description: `known_hosts (${knownHostsPath}, ${allowedDigests.length} key(s))`,
    allowedDigests,
    revokedDigests,
    hostVerifier: createHostKeyVerifier({ allowedDigests, revokedDigests }),
  }
}

export function isRetryableSshError(error) {
  const message = String(error?.message || error || '')
  if (/host denied|verification failed|host key/i.test(message)) {
    return false
  }
  return /handshake|ECONNRESET|ETIMEDOUT|EPIPE|ENOTCONN|Socket closed|Connection lost|connect/i.test(message)
}

export function buildSshConnectOptions({ sshHost, sshPort, sshUser, sshPassword, hostVerifier }) {
  const connectOptions = {
    host: sshHost,
    port: sshPort,
    username: sshUser,
    hostHash: 'sha256',
    hostVerifier: typeof hostVerifier === 'function' ? hostVerifier : () => false,
  }
  if (sshPassword) {
    connectOptions.password = sshPassword
  }
  return connectOptions
}

async function runRemoteBashOnce({
  sshHost,
  sshPort,
  sshUser,
  sshPassword,
  hostVerifier,
  remoteCommand,
}) {
  return new Promise((resolve, reject) => {
    const conn = new Client()
    conn.on('ready', () => {
      conn.exec(`bash -lc ${shEscape(remoteCommand)}`, (err, stream) => {
        if (err) {
          conn.end()
          reject(err)
          return
        }

        stream.on('close', (code) => {
          conn.end()
          if (code === 0) resolve()
          else reject(new Error(`remote command exited with code ${code ?? 'unknown'}`))
        })
        stream.stderr.on('data', (chunk) => process.stderr.write(chunk))
        stream.on('data', (chunk) => process.stdout.write(chunk))
        stream.end()
      })
    })
    conn.on('error', reject)
    conn.connect(buildSshConnectOptions({ sshHost, sshPort, sshUser, sshPassword, hostVerifier }))
  })
}

async function runRemoteBash(options) {
  const maxAttempts = 5
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await runRemoteBashOnce(options)
      return
    } catch (error) {
      if (attempt >= maxAttempts || !isRetryableSshError(error)) {
        throw error
      }
      const waitMs = attempt * 3000
      console.warn(
        `SSH attempt ${attempt}/${maxAttempts} failed: ${error.message}. Retrying in ${waitMs / 1000}s...`,
      )
      await sleep(waitMs)
    }
  }
}

async function main() {
  if (hasFlag('--help')) {
    printHelp()
    return
  }

  const dryRun = hasFlag('--dry-run')
  const noImageUpdate = hasFlag('--no-image-update')
  const repoRoot = process.cwd()
  const configPath = path.resolve(repoRoot, getArgValue('--config') || '.env.deploy')
  const landingRoot = path.resolve(repoRoot, 'landing')
  const dockerfilePath = path.resolve(landingRoot, 'Dockerfile')

  if (!fs.existsSync(dockerfilePath)) {
    throw new Error(`dockerfile not found: ${dockerfilePath}`)
  }

  const deployEnv = parseEnvFile(configPath)

  const registry = deployEnv.DOCKER_REGISTRY || ''
  const dockerUsername = deployEnv.DOCKER_USERNAME || ''
  const dockerPassword = deployEnv.DOCKER_PASSWORD || ''
  const sshHost = deployEnv.SSH_HOST
  const sshUser = deployEnv.SSH_USERNAME
  const sshPassword = deployEnv.SSH_PASSWORD || ''
  const sshPort = Number(deployEnv.SSH_PORT || '22')
  const sshHostKeySha256 = (deployEnv.SSH_HOST_KEY_SHA256 || '').trim()
  const sshKnownHosts = (deployEnv.SSH_KNOWN_HOSTS || '').trim()

  if (!registry) {
    throw new Error('DOCKER_REGISTRY is required in deploy config')
  }
  if (!sshHost || !sshUser) {
    throw new Error('SSH_HOST and SSH_USERNAME are required in deploy config')
  }
  if (!dockerUsername || !dockerPassword) {
    throw new Error('DOCKER_USERNAME and DOCKER_PASSWORD are required in deploy config')
  }

  const hostKeyPolicy = resolveHostKeyPolicy({
    sshHost,
    sshPort,
    sshHostKeySha256,
    sshKnownHosts,
    repoRoot,
  })

  const imageName = getArgValue('--image') || deployEnv.DOCKER_IMAGE_NAME || 'boss-cli-landing'
  const imageTag =
    getArgValue('--tag') ||
    deployEnv.DEPLOY_TAG ||
    deployEnv.DOCKER_IMAGE_TAG ||
    (process.env.GITHUB_SHA ? process.env.GITHUB_SHA.slice(0, 7) : '') ||
    'latest'
  const containerName = getArgValue('--container') || deployEnv.DEPLOY_CONTAINER_NAME || 'boss-cli-landing'
  const frontendHostPort =
    getArgValue('--host-port') ||
    deployEnv.DEPLOY_PUBLISH_PORT ||
    deployEnv.REMOTE_FRONTEND_PORT ||
    deployEnv.REMOTE_HOST_PORT ||
    '38522'
  const containerTz = (deployEnv.DEPLOY_CONTAINER_TZ || '').trim()
  const skipImageUpdate = noImageUpdate || isTruthy(deployEnv.DEPLOY_SKIP_IMAGE_UPDATE)
  const dockerPlatform = (deployEnv.DEPLOY_DOCKER_PLATFORM || 'linux/amd64').trim()
  const pullBaseImages =
    hasFlag('--pull-base') || isTruthy(deployEnv.DEPLOY_DOCKER_PULL_BASE)

  const imageRef = `${registry.replace(/\/+$/, '')}/${imageName}:${imageTag}`
  const registryLoginHost = parseRegistryLoginHost(registry)
  const dockerPasswordB64 = Buffer.from(dockerPassword, 'utf8').toString('base64')
  const tzFlag = containerTz ? `-e TZ=${shEscape(containerTz)}` : ''

  const remoteImagePrepare = skipImageUpdate
    ? "echo 'skip image update: use existing remote image'"
    : [
        `REG_PASS="$(printf %s ${shEscape(dockerPasswordB64)} | base64 -d)"`,
        `printf '%s' "$REG_PASS" | docker login ${shEscape(registryLoginHost)} -u ${shEscape(dockerUsername)} --password-stdin`,
        'unset REG_PASS',
        `docker pull ${shEscape(imageRef)}`,
      ].join(' && ')

  const remoteCommand = [
    'set -e',
    remoteImagePrepare,
    `(docker rm -f ${shEscape(containerName)} >/dev/null 2>&1 || true)`,
    [
      'docker run -d',
      `--name ${shEscape(containerName)}`,
      '--restart unless-stopped',
      `-p ${shEscape(`${frontendHostPort}:3000`)}`,
      tzFlag,
      shEscape(imageRef),
    ].filter(Boolean).join(' '),
    `echo "[deploy] 容器已启动: ${containerName}"`,
  ].join(' && ')

  console.log('Deploy plan:')
  console.log('- mode: landing-only')
  console.log(`- dockerfile: ${path.relative(repoRoot, dockerfilePath)}`)
  console.log(`- image: ${imageRef}`)
  console.log(`- remote: ${sshUser}@${sshHost}:${sshPort}`)
  console.log(`- ssh host verification: ${hostKeyPolicy.description}`)
  console.log(`- container: ${containerName}`)
  console.log(`- ports: ${frontendHostPort}->3000`)
  console.log(`- docker platform: ${dockerPlatform}`)
  console.log(`- image update: ${skipImageUpdate ? 'disabled' : 'enabled'}`)
  if (!skipImageUpdate) {
    console.log(`- docker build base images: ${pullBaseImages ? 'pull from registry' : 'local only (--pull=false)'}`)
  }
  if (dryRun) {
    console.log('\n[dry-run] skip execution')
    return
  }

  if (!skipImageUpdate) {
    console.log('\n[1/4] Building local docker image...')
    const buildArgs = pullBaseImages
      ? ['build', '--platform', dockerPlatform, '--pull=true', '-f', dockerfilePath, '-t', imageRef, landingRoot]
      : ['build', '--platform', dockerPlatform, '--pull=false', '-f', dockerfilePath, '-t', imageRef, landingRoot]
    await run('docker', buildArgs, { cwd: repoRoot })

    console.log('\n[2/4] Logging in to registry...')
    await run('docker', ['login', registryLoginHost, '-u', dockerUsername, '--password-stdin'], {
      input: `${dockerPassword}\n`,
      redactedArgs: ['login', registryLoginHost, '-u', dockerUsername, '--password-stdin'],
    })

    console.log('\n[3/4] Pushing image...')
    await run('docker', ['push', imageRef], { cwd: repoRoot })
  } else {
    console.log('\n[1-3/4] Image update disabled; skip local build/login/push.')
  }

  console.log('\n[4/4] SSH to server, pull image, and run container...')
  await runRemoteBash({
    sshHost,
    sshPort,
    sshUser,
    sshPassword,
    hostVerifier: hostKeyPolicy.hostVerifier,
    remoteCommand,
  })

  console.log('\nDeploy completed.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`Deploy failed: ${error.message}`)
    process.exit(1)
  })
}
