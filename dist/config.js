import { existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
export function getAgentSkillsDir() {
    const raw = process.env.BOSS_AGENT_SKILLS_DIR?.trim();
    if (raw && raw.length > 0) {
        return raw;
    }
    return join(homedir(), '.agents', 'skills');
}
export const APP_HOME = join(homedir(), '.boss-cli');
export const JD_DIR = join(APP_HOME, 'jd');
export const CACHE_DIR = join(APP_HOME, '.cache');
export const BROWSER_USER_DATA_DIR = join(CACHE_DIR, 'browser-data');
export const RESUME_SCREENSHOTS_DIR = join(CACHE_DIR, 'resume-screenshots');
export const RESUME_OCR_DIR = join(CACHE_DIR, 'ocr');
let appDataLayoutReady = false;
export function ensureAppDataLayout() {
    if (appDataLayoutReady) {
        return;
    }
    appDataLayoutReady = true;
    if (!existsSync(CACHE_DIR)) {
        mkdirSync(CACHE_DIR, { recursive: true });
    }
    if (!existsSync(BROWSER_USER_DATA_DIR)) {
        mkdirSync(BROWSER_USER_DATA_DIR, { recursive: true });
    }
    if (!existsSync(JD_DIR)) {
        mkdirSync(JD_DIR, { recursive: true });
    }
    if (!existsSync(RESUME_SCREENSHOTS_DIR)) {
        mkdirSync(RESUME_SCREENSHOTS_DIR, { recursive: true });
    }
    if (!existsSync(RESUME_OCR_DIR)) {
        mkdirSync(RESUME_OCR_DIR, { recursive: true });
    }
    const agentSkills = getAgentSkillsDir();
    if (!existsSync(agentSkills)) {
        mkdirSync(agentSkills, { recursive: true });
    }
}
//# sourceMappingURL=config.js.map