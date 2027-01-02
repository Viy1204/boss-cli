#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { APP_HOME } from '../config.js';
import { classifyCliError } from '../common/errors.js';
import { runCli, isReadlineAbortError } from './cliRouter.js';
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
        const classified = classifyCliError(error);
        console.error('❌ 执行出错:', error);
        if (error instanceof Error) {
            console.error('错误信息:', error.message);
        }
        process.exit(classified.exitCode);
    }
}
main().catch((err) => {
    const classified = classifyCliError(err);
    console.error('❌ 未捕获错误:', err);
    process.exit(classified.exitCode);
});
//# sourceMappingURL=index.js.map