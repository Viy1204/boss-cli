import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_HOME } from '../config.js';
export const BAIDU_ENV_KEYS = {
    apiKey: 'BOSS_BAIDU_API_KEY',
    secretKey: 'BOSS_BAIDU_SECRET_KEY',
};
const USER_ENV_PATH = join(APP_HOME, '.env');
function formatEnvLine(key, value) {
    if (/^[A-Za-z0-9_.\-]+$/.test(value)) {
        return `${key}=${value}`;
    }
    return `${key}="${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n')}"`;
}
function mergeUserEnv(updates) {
    if (!existsSync(APP_HOME)) {
        mkdirSync(APP_HOME, { recursive: true, mode: 0o700 });
    }
    const dropKeys = new Set(Object.keys(updates));
    let lines = [];
    if (existsSync(USER_ENV_PATH)) {
        const raw = readFileSync(USER_ENV_PATH, 'utf8');
        lines = raw.split(/\r?\n/);
    }
    const kept = [];
    for (const line of lines) {
        const m = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
        if (m && dropKeys.has(m[1])) {
            continue;
        }
        kept.push(line);
    }
    while (kept.length > 0 && kept[kept.length - 1] === '') {
        kept.pop();
    }
    const out = kept.length > 0 ? [...kept, ''] : [];
    for (const [k, v] of Object.entries(updates)) {
        out.push(formatEnvLine(k, v));
    }
    out.push('');
    writeFileSync(USER_ENV_PATH, out.join('\n'), { encoding: 'utf8', mode: 0o600 });
    if (process.platform !== 'win32') {
        chmodSync(USER_ENV_PATH, 0o600);
    }
}
export function getUserEnvPathForBaidu() {
    return USER_ENV_PATH;
}
export function writeBaiduCredentialsToUserEnv(apiKey, secretKey) {
    mergeUserEnv({
        [BAIDU_ENV_KEYS.apiKey]: apiKey,
        [BAIDU_ENV_KEYS.secretKey]: secretKey,
    });
}
//# sourceMappingURL=baidu_user_env.js.map