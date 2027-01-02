#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { APP_HOME } from '../config.js';
import { runCli, isReadlineAbortError, resolveCliExitCode } from './cliRouter.js';
const userEnvPath = join(APP_HOME, '.env');
if (existsSync(userEnvPath)) {
    loadEnv({ path: userEnvPath, quiet: true });
}
loadEnv({ quiet: true });
async function main() {
    const args = process.argv.slice(2);
    try {
        await runCli(args);
    }
    catch (error) {
        if (isReadlineAbortError(error)) {
            process.exit(0);
        }
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(resolveCliExitCode(error));
    }
}
main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(resolveCliExitCode(err));
});
//# sourceMappingURL=index.js.map