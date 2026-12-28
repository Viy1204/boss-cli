import process from 'node:process';
import { getPackageMeta } from './version.js';
const BANNER_WIDTH = 60;
const BANNER_ART = [
    '  ____   ____   _____ _____        _____ _      _____ ',
    ' |  _ \\ / __ \\ / ____/ ____|      / ____| |    |_   _|',
    ' | |_) | |  | | (___| (___ ______| |    | |      | |  ',
    ' |  _ <| |  | |\\___ \\\\___ \\______| |    | |      | |  ',
    ' | |_) | |__| |____) |___) |     | |____| |____ _| |_ ',
    ' |____/ \\____/|_____/_____/       \\_____|______|_____|',
];
function padCenter(line, width) {
    const t = line.length > width ? line.slice(0, width) : line;
    if (t.length >= width)
        return t;
    return t
        .padStart(Math.floor((width + t.length) / 2), ' ')
        .padEnd(width, ' ');
}
const BANNER_LINES = BANNER_ART.map((line) => padCenter(line, BANNER_WIDTH));
const BG = '\x1b[40m';
const FG = '\x1b[97m';
const BD = '\x1b[1m';
const Z = '\x1b[0m';
function styleBannerLine(content) {
    return `${BG}${FG}${BD}${content}${Z}`;
}
function blankBannerLine(useAnsi) {
    if (useAnsi) {
        console.error(styleBannerLine(' '.repeat(BANNER_WIDTH)));
    }
    else {
        console.error('');
    }
}
export function printBossInteractiveBanner() {
    const useAnsi = !process.env.NO_COLOR && process.env.TERM !== 'dumb' && (process.stderr.isTTY ?? false);
    const repoUrl = 'https://github.com/joohw/boss-cli';
    console.error('');
    if (useAnsi) {
        blankBannerLine(true);
        for (const line of BANNER_LINES) {
            console.error(styleBannerLine(line));
        }
        blankBannerLine(true);
    }
    else {
        blankBannerLine(false);
        for (const line of BANNER_LINES) {
            console.error(line);
        }
        blankBannerLine(false);
    }
    const { version } = getPackageMeta();
    console.error(`⭐ 欢迎使用 boss-cli v${version}`);
    console.error(`🌟 GitHub: ${repoUrl}`);
    console.error('✨ 欢迎提交 Issue 或 Star');
    console.error('💫 exit/quit 退出交互模式');
    console.error('🌠 输入 help 查看所有可用命令。');
    console.error('');
}
//# sourceMappingURL=banner.js.map