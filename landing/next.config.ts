import fs from 'node:fs'
import path from 'node:path'
import type { NextConfig } from 'next'

function readRootCliVersion(): string | undefined {
  const rootPkgPath = path.resolve(process.cwd(), '../package.json')
  if (!fs.existsSync(rootPkgPath)) return undefined

  try {
    const raw = fs.readFileSync(rootPkgPath, 'utf8')
    const parsed = JSON.parse(raw) as { name?: unknown; version?: unknown }
    if (
      parsed.name === '@viyzhu/boss-cli-fork' &&
      typeof parsed.version === 'string' &&
      parsed.version.trim().length > 0
    ) {
      return parsed.version.trim()
    }
  } catch {
    return undefined
  }

  return undefined
}

const cliVersion = process.env.NEXT_PUBLIC_CLI_VERSION || readRootCliVersion()

const nextConfig: NextConfig = {
  env: {
    ...(cliVersion ? { NEXT_PUBLIC_CLI_VERSION: cliVersion } : {}),
  },
}

export default nextConfig
