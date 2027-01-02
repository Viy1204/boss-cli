import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { closeRemoteBrowser, detachBrowserSession, probeRemoteHeadless, REMOTE_DEBUGGING_PORT, resolveHeadlessFromEnv, } from '../browser/index.js';
import { CHAT_LIST_TABS, parseChatListTab, implChatAction, implChatActionResult, implLogin, implListCandidates, implListCandidatesResult, implListUnreadCandidates, implListUnreadCandidatesResult, implOpenChatByIndex, implOpenChatByIndexResult, implListPositions, implListPositionsResult, implListPositionsWithOptions, implListPositionsWithOptionsResult, implNormalSearch, implNormalSearchResult, runReload, runFavorite, runFavoriteResult, parseFilterLabels, implOpenChat, implOpenChatResult, implRecommend, implRecommendResult, implPreview, implPreviewResult, implRecommendGreet, implRecommendGreetResult, implSetBaiduCredentials, implBossSearch, implSendMessage, implSendMessageResult, } from '../toolset/index.js';
import { printBossInteractiveBanner } from './banner.js';
import { printPackageUpdateNoticeIfDue, printVersionInfo, runPackageUpdate, } from './version.js';
import { acquireBusyLock, releaseBusyLock } from '../common/busy_lock.js';
import { buildErrorEnvelope, buildSuccessEnvelope, classifyCliError, CliError, } from '../common/errors.js';
import { assertRiskStopAllowed, clearRiskStop, getRiskStopFilePath, readRiskStop, recordRiskStop, RISK_STOP_HINT, } from '../common/risk_stop.js';
const JSON_CAPABLE_COMMANDS = new Set([
    'list',
    'chat',
    'action',
    'send',
    'positions',
    'jd',
    'recommend',
    'search',
    'preview',
    'favorite',
    'greet',
    'risk',
]);
const RISK_STOP_GATED_COMMANDS = new Set([
    'list',
    'chat',
    'action',
    'send',
    'positions',
    'jd',
    'recommend',
    'search',
    'preview',
    'favorite',
    'greet',
    'reload',
    'deep-search',
    'deepsearch',
]);
const VALUE_OPTIONS_BY_COMMAND = {
    list: new Set(['--limit', '--tab']),
    chat: new Set(['--index', '-i', '--action', '--remark']),
    action: new Set(['--remark', '--type', '--action']),
    send: new Set(['--text', '-t']),
    search: new Set([
        '--job',
        '--city',
        '--degree',
        '--degree-range',
        '--school',
        '--exp',
        '--exp-range',
        '--age',
        '--age-range',
        '--status',
        '--job-hop',
        '--major',
    ]),
    preview: new Set(['--index', '-i', '--snapshot-ref']),
    favorite: new Set(['--index']),
    greet: new Set(['--job', '--index', '-i', '--snapshot-ref']),
};
function shouldRunHeadless() {
    return resolveHeadlessFromEnv();
}
function configureHeadlessForCommand(cmd) {
    if (cmd === 'login') {
        process.env.BOSS_BROWSER_HEADLESS = 'false';
        return;
    }
    process.env.BOSS_BROWSER_HEADLESS = shouldRunHeadless() ? 'true' : 'false';
}
async function cleanupAfterCommand(_cmd, nonInteractive) {
    if (!nonInteractive) {
        return;
    }
    await detachBrowserSession();
}
function die(msg) {
    throw new CliError(msg);
}
export function isReadlineAbortError(e) {
    if (e === null || typeof e !== 'object') {
        return false;
    }
    const err = e;
    return err.name === 'AbortError' || err.code === 'ABORT_ERR';
}
function splitShellLine(line) {
    const out = [];
    let cur = '';
    let quote = null;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quote) {
            if (c === quote) {
                quote = null;
            }
            else {
                cur += c;
            }
            continue;
        }
        if (c === '"' || c === "'") {
            quote = c;
            continue;
        }
        if (/\s/.test(c)) {
            if (cur.length > 0) {
                out.push(cur);
                cur = '';
            }
            continue;
        }
        cur += c;
    }
    if (cur.length > 0) {
        out.push(cur);
    }
    return out;
}
function normalizeSubcommand(cmd) {
    switch (cmd) {
        case 'list-candidates':
            return 'list';
        case 'open-chat':
            return 'chat';
        case 'send-message':
            return 'send';
        case 'list-positions':
            return 'positions';
        default:
            return cmd;
    }
}
function printHelp() {
    console.error(`boss-cli — Boss 直聘浏览器自动化（纯 CLI，无 Agent 运行时）

用法与说明:
  boss
      无参数不支持交互模式；请使用 boss help 查看命令
      源码开发时通过 npm run dev 进入交互模式；提示符 boss>，exit / quit 退出；Ctrl+C 正常结束
  boss help | --help | -h
      显示本帮助
  boss version | ver（或 -v / --version）
      显示当前安装包名与版本，并检查 npm 是否有更新
  boss update
      通过 npm 全局更新当前安装包；本 fork 为 @viyzhu/boss-cli-fork
  boss shutdown
      关闭常驻浏览器，保留浏览器数据目录；登录是否有效以平台为准，下条业务命令会重新启动浏览器
      浏览器默认有头且跨命令常驻；BOSS_BROWSER_HEADLESS 优先于 RECRUIT_BROWSER_HIDDEN
      切换有头/无头配置后须先 boss shutdown，下条命令才按新配置启动
  boss reload
      刷新当前已登录的 Boss 主壳页并等待侧栏就绪；旧搜索快照失效，需重新执行原只读命令
      不接受参数；登录/验证页须先人工处理，不会自动刷新或重做招聘操作
  boss login
      打开可见登录页后立即返回，不等待或确认登录成功；请在浏览器中完成人工登录和验证
  boss risk [--clear] [--json]
      查看或清除本地风控停止记录（~/.boss-cli/risk-stop.json）；风控停止激活时仍可执行
      --clear 仅清除本地停止记录，不代表 BOSS 直聘已解除账号限制
  boss list [--unread] [--all | --limit <数量>] [--tab <全部|新招呼|沟通中|已约面>]
      读取聊天列表候选人；默认读取「全部」顶部分类首屏窗口，--unread 仅显示未读（角标>0）
      --all 向下滚动并等待懒加载读完当前分类全部会话；--limit <数量> 最多读取指定人数（与 --all 互斥）
      --tab <全部|新招呼|沟通中|已约面> 切换沟通页顶部分类后再读取；不传时若存在顶部分类栏则切回「全部」
  boss chat <姓名> [--strict]
      打开指定联系人会话；默认包含匹配，--strict 为精确匹配
  boss chat [姓名] --index <序号> [--unread] [--strict]
      按 boss list 输出的 1-based 序号打开会话；--unread 表示序号对应 boss list --unread
      同时提供姓名时会校验该序号候选人姓名，--strict 表示精确校验
      仅用于已建立联系的候选人（即在 list 里可见的会话对象）
  boss action <操作> [--remark <备注>]
      仅在当前聊天页已打开候选人详情时执行操作，并只返回 action 执行结果
      操作: resume | not-fit | remark | agree-resume | request-attachment-resume | history | wechat
      resume：直接读取在线简历，无须先索要附件或等对方回复；默认保存 PNG 并输出路径
      OCR 默认关闭，需显式设置 BOSS_RESUME_OCR=1 和百度密钥；仅识别截图，折叠内容不自动展开，不提供结构化简历 JSON
      agree-resume：同意接收附件简历请求；request-attachment-resume：工具栏「求简历」，确认后发送默认话术（需双方各至少发过一条消息）
      附件请求与在线简历读取独立；当前不提供附件下载命令
      操作为 remark 时必须提供 --remark
  boss send --text <内容> [--request-resume]
      向当前已打开的候选人会话发送文本；-t 是 --text 的别名
      --request-resume：发送后延迟片刻自动执行「求简历」操作
      返回仅确认已提交发送，不代表送达；后续求简历失败也可能已发出文本，请核对聊天记录后再决定是否重试
  boss positions
      读取当前职位列表（含开放/待开放/已关闭状态）；只读job_v2列表frame，统计有职位但无卡片时会报错
  boss jd <name>
      读取指定职位 JD，缓存到 ~/.boss-cli/jd/ 下的 .md；命中已有缓存时直接返回，不访问职位页
  boss recommend [岗位关键字]
      进入推荐页并读取推荐列表；带岗位关键字时先在岗位下拉中模糊匹配并切换
  boss search [关键词] [--job <岗位>] [--city <城市>] [--school <院校要求>]
              [--degree <学历>|--degree-range <下限-上限>]
              [--exp <经验要求>|--exp-range <下限-上限>]
              [--age <年龄要求>|--age-range <下限-上限>]
              [--status <求职状态>] [--job-hop <跳槽频率>] [--major <专业>]
              [--exclude-viewed] [--exclude-colleague-exchange]
      点击侧栏进入「搜索」页，不用goto重载；提供关键词才执行查询并输出经验证的结果
      无关键词仅进入表单并清旧快照，不应用岗位/筛选参数、不复用页面旧结果
      有关键词时先检查并清除旧筛选，再按参数重设；无残留不重复点击清空
      --job     先确保「不限职位」，再唯一匹配目标并绑定本次选岗请求；重复同岗位也重新绑定，不传只切不限职位
      --city    搜索城市，如 --city 深圳；不传则读环境变量 BOSS_SEARCH_CITY，仍为空则不操作城市控件
                城市不在清空筛选范围内，可能沿用页面已有值或被平台在换岗时清除；需要固定城市请显式指定
                只接受完全匹配的联想项，匹配不上会报错并列出候选，不会替你猜
      --degree  学历要求：不限 / 本科及以上 / 硕士及以上 / 博士
      --degree-range  学历要求的自定义区间（拖滑块），如 --degree-range 大专-本科；
                两端取值：初中及以下 / 中专/中技 / 高中 / 大专 / 本科 / 硕士 / 博士；与 --degree 互斥
      --school  院校要求，可多选用逗号分隔：统招本科 / 双一流院校 / 211院校 / 985院校 /
                留学生 / QS 100 / QS 500 / 只看第一学历（页面提示＝第一学历为全日制本科）
      --exp     经验要求，单选：在校/应届 / 25年毕业 / 26年毕业 / 26年后毕业 / 1-3年 /
                3-5年 / 5-10年
      --exp-range  经验要求的自定义区间（拖页面上那个滑块），如 --exp-range 3-8；
                两端收「应届」、1-10 的整数年、「10+」；与 --exp 互斥
      --age     年龄要求，单选：20-25 / 25-30 / 30-35 / 35-40 / 40-50 / 50以上
      --age-range  年龄要求的自定义区间，如 --age-range 23-27；
                两端收 16-46 的整数、「46+」；与 --age 互斥
      --status  求职状态，可多选用逗号分隔：离职-随时到岗 / 在职-暂不考虑 / 在职-考虑机会 /
                在职-月内到岗
      --job-hop 跳槽频率，单选：5年少于3份 / 时间≥1年（≥ 可以写成 >=）
      --major   专业，可多选用逗号分隔，最多 10 个；只认完全匹配（如「计算机科学与技术」）
      --exclude-viewed              勾选「过滤近14天查看」（viewResume=1）
      --exclude-colleague-exchange  勾选「近30天未和同事交换简历」（exchangeResume=1）
      生效的筛选条件会回显在结果标题里，读的是页面实时状态而不是你传的参数
      最终验证当前可见搜索iframe及预期条件；geeks响应须匹配关键词/岗位/排除参数、HTTP2xx且code0，候选人ID顺序与DOM一致后才创建快照
      隐藏/最小化时非动画DOM条件用100ms轮询；不改变用户窗口状态
  boss preview <姓名> 或 boss preview [姓名] --index <序号>（推荐页）
  boss preview [姓名] --index <序号> --snapshot-ref <引用>（搜索池）
      直接预览在线简历，无须先打招呼或索要附件；须先运行 recommend 或带关键词的 search 加载当前列表
      须当前已在「推荐」(/web/chat/recommend) 或「常规搜索」(/web/chat/search)；不自动切换列表页
      --index 使用最近一次列表输出的 1-based 序号；同名须用序号，同时提供姓名时校验同一目标
      搜索结果每行附快照引用，预览、试跑和正式沟通须沿用相同序号和引用；15分钟有效
      默认保存 PNG 并输出路径；OCR 默认关闭，不支持 --job；旧深搜页分支暂不可用
      OCR 失败仍报错，并保留已保存 PNG 的绝对路径及失败原因
  boss favorite <姓名> 或 boss favorite [姓名] --index <序号> [--remove]
      根据当前页面从搜索、推荐或收藏列表的有效快照定位唯一候选人；不自动切页
      默认设为已收藏，--remove 设为未收藏；状态已满足时不重复点击
      搜索/推荐序号来自最近一次 search/recommend，收藏序号来自最近一次 favorite --list，不能混用
      同名须用序号，同时提供姓名时校验同一目标；快照15分钟有效，身份/资料/顺序变化后须重读
      详情平台ID与来源一致后才操作；未知状态或结果未确认时报错，取消收藏后旧收藏列表编号失效
  boss favorite --list
      进入互动页 /web/chat/interaction 并刷新「收藏牛人」标签，读取平台当前已加载收藏列表
      --list 不能与姓名、--index 或 --remove 同用；未加载全量时明确说明，不以零条DOM冒充空列表
  boss greet <姓名> [--job <岗位关键字>]
      须当前已在「推荐」(/web/chat/recommend) 且列表已加载；不自动切换列表页；旧深搜页分支暂不可用
      对当前列表中的候选人点击“打招呼”
      可选 --job 先在岗位下拉中模糊匹配并切换（与 recommend 共用同一套选择逻辑）
      会消耗打招呼次数且单次成本较高，请谨慎使用
  boss greet [关键词] --index <序号> --snapshot-ref <引用> [--job <岗位关键字>] [--dry-run]
      当前在「常规搜索/搜索池」(/web/chat/search) 时生效；须先跑 boss search 加载列表
      复制同一行的原序号与快照引用，15 分钟有效；关键词仅用于额外核对
      同时传关键词和 --index 时必须匹配同一张卡；允许末尾追加新卡及平台移除其他已沟通卡片，但存活卡片换序、目标卡片移出、身份重复、资料变化（活跃状态除外）、DOM 全量重建或引用失效时停止，先核对触达，勿自动补发
      详情打开后校验平台encryptGeekId、原卡片对象和除活跃文案外的资料，不按打码姓名重新定位；ID缺失或变化立即停止
      --job 须在确认弹层唯一匹配，选中岗位不符即停止
      --dry-run 仅支持搜索池：点击前检查单在线职位、默认职位记忆或已在沟通按钮等直发风险并阻断；无风险时点击沟通入口后读取弹层并取消，不点确认、不修改持久开聊模式；推荐/深搜页明确拒绝
      正式执行先用账号权益（兼容 VVIP/VIP/通用标题），并先关闭 .dialog-lib-resume 详情抽屉再点击沟通入口；确认前自动取消勾选默认开聊职位；只有弹层明确权益不足且确认不可用时，才验证切卡模式后重试并确认
      入口点击后未出现弹层时输出脱敏诊断（弹层数/按钮变化/提示/相关接口）并保持当前搜索页，须人工核对或用 boss list --all 确认；dry-run 也不能保证平台未直接发送
      提交确认不可撤回；弹层关闭不证明发送成功或实际扣费，须人工核对，不能直接记为已发送
  boss deep-search（暂不可用）
      实现仍依赖已下线的 /web/chat/aiform，尚未适配新版 /web/chat/search/ai；请在网页端人工使用
      保留的旧页面参数：[岗位关键字] 或 --job <岗位关键字>；--core <核心要求>、--bonus <加分项>（可重复）
      --clear-core / --clear-bonus 清空对应分组；以上参数不表示新版已适配
      旧实现中仅显式提供 --match 才点击「立即匹配」并消耗匹配次数，最多输出最新 20 条

JSON 输出与退出码:
  --json
      所有查询与操作子命令（list / chat / action / send / positions / jd / recommend / search / preview / favorite / greet）以及 risk 均支持 --json
      开启后 stdout 仅输出单个 JSON 对象 { ok, command, data, error, exitCode }；更新提示与诊断日志仅写入 stderr
      不传 --json 时保持原有纯文本输出格式
  退出码:
      0  成功
      1  通用错误或参数用法错误（CLI_ERROR / COMMAND_ERROR）
      2  登录态缺失或已过期（AUTH_EXPIRED）
      3  触发风控熔断或命中本地风控停止记录（RISK_CONTROL）
      4  遇到 VIP/付费权益弹层阻断（PAYWALL_BLOCKED）
  
  !!鉴于boss的风控机制存在更新，且本cli的功能在逐步完善中，若遇到部分操作问题，请先检查版本更新
`);
}
function parseOpts(argv, booleanFlags) {
    const rest = [];
    const flags = new Set();
    const opts = {};
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--') {
            rest.push(...argv.slice(i + 1));
            break;
        }
        if (a.startsWith('--')) {
            const eq = a.indexOf('=');
            if (eq !== -1) {
                const k = a.slice(2, eq);
                opts[k] = a.slice(eq + 1);
                continue;
            }
            const key = a.slice(2);
            const next = argv[i + 1];
            if (!booleanFlags?.has(key) && next !== undefined && !next.startsWith('-')) {
                opts[key] = next;
                i += 1;
            }
            else {
                flags.add(key);
            }
            continue;
        }
        if (a.startsWith('-') && a.length > 1 && !a.startsWith('--')) {
            const short = a.slice(1);
            const next = argv[i + 1];
            if (short === 't' && next !== undefined && !next.startsWith('-')) {
                opts.t = next;
                i += 1;
                continue;
            }
            if (!/^\d/.test(short)) {
                flags.add(short);
                continue;
            }
        }
        rest.push(a);
    }
    return { rest, flags, opts };
}
function splitRequirementArg(value) {
    return value
        .split(/\r?\n|[;；]/)
        .map((x) => x.trim())
        .filter(Boolean);
}
function parseDeepSearchArgs(argv) {
    const positional = [];
    const coreRequirements = [];
    const bonusRequirements = [];
    let jobKeyword = '';
    let match = false;
    let coreSpecified = false;
    let bonusSpecified = false;
    function readValue(i, key) {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('-')) {
            die(`❌ deep-search 参数 ${key} 需要提供值`);
        }
        return { value: next, nextIndex: i + 1 };
    }
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--match') {
            match = true;
            continue;
        }
        if (arg === '--clear-core') {
            coreSpecified = true;
            coreRequirements.length = 0;
            continue;
        }
        if (arg === '--clear-bonus') {
            bonusSpecified = true;
            bonusRequirements.length = 0;
            continue;
        }
        if (arg === '--job' || arg === '-j') {
            const read = readValue(i, arg);
            jobKeyword = read.value.trim();
            i = read.nextIndex;
            continue;
        }
        if (arg.startsWith('--job=')) {
            jobKeyword = arg.slice('--job='.length).trim();
            continue;
        }
        if (arg === '--core' || arg === '-c') {
            const read = readValue(i, arg);
            coreSpecified = true;
            coreRequirements.push(...splitRequirementArg(read.value));
            i = read.nextIndex;
            continue;
        }
        if (arg.startsWith('--core=')) {
            coreSpecified = true;
            coreRequirements.push(...splitRequirementArg(arg.slice('--core='.length)));
            continue;
        }
        if (arg === '--bonus' || arg === '-b') {
            const read = readValue(i, arg);
            bonusSpecified = true;
            bonusRequirements.push(...splitRequirementArg(read.value));
            i = read.nextIndex;
            continue;
        }
        if (arg.startsWith('--bonus=')) {
            bonusSpecified = true;
            bonusRequirements.push(...splitRequirementArg(arg.slice('--bonus='.length)));
            continue;
        }
        if (arg.startsWith('-')) {
            die(`❌ deep-search 不支持参数: ${arg}`);
        }
        positional.push(arg);
    }
    if (!jobKeyword && positional.length > 0) {
        jobKeyword = positional.join(' ').trim();
    }
    else if (jobKeyword && positional.length > 0) {
        die('❌ deep-search 已提供 --job 时，不再支持额外的位置参数');
    }
    return {
        jobKeyword: jobKeyword || undefined,
        coreRequirements: coreSpecified ? coreRequirements : undefined,
        bonusRequirements: bonusSpecified ? bonusRequirements : undefined,
        match,
    };
}
function printStdout(text) {
    const t = text.trimEnd();
    if (t.length > 0) {
        console.log(t);
    }
}
function startProcessingSpinner() {
    if (!output.isTTY) {
        return () => { };
    }
    const frames = ['|', '/', '-', '\\'];
    let idx = 0;
    output.write(`${frames[idx]}\r`);
    const timer = setInterval(() => {
        idx = (idx + 1) % frames.length;
        output.write(`${frames[idx]}\r`);
    }, 90);
    timer.unref();
    return () => {
        clearInterval(timer);
        output.write(' \r');
    };
}
function normalizeCliArgv(argv) {
    if (argv.length > 1 && argv[0] === '--json') {
        return [argv[1], ...argv.slice(2), '--json'];
    }
    return argv;
}
export function extractJsonFlag(cmd, tail) {
    const supportsJson = JSON_CAPABLE_COMMANDS.has(cmd);
    const valueOpts = VALUE_OPTIONS_BY_COMMAND[cmd] ?? new Set();
    const args = [];
    let json = false;
    for (let i = 0; i < tail.length; i++) {
        const arg = tail[i];
        if (arg === '--') {
            args.push(...tail.slice(i));
            break;
        }
        if (valueOpts.has(arg) && i + 1 < tail.length) {
            args.push(arg, tail[i + 1]);
            i += 1;
            continue;
        }
        if (supportsJson && arg === '--json') {
            json = true;
            continue;
        }
        if (supportsJson && arg.startsWith('--json=')) {
            die(`❌ ${cmd} 的 --json 不接受参数值。`);
        }
        args.push(arg);
    }
    return { json, args };
}
function peekCommandAndJsonMode(argv) {
    const normalized = normalizeCliArgv(argv);
    const command = normalizeSubcommand(normalized[0] ?? '');
    if (!JSON_CAPABLE_COMMANDS.has(command)) {
        return { command, json: false };
    }
    const valueOpts = VALUE_OPTIONS_BY_COMMAND[command] ?? new Set();
    const tail = normalized.slice(1);
    for (let i = 0; i < tail.length; i++) {
        const arg = tail[i];
        if (arg === '--') {
            break;
        }
        if (valueOpts.has(arg) && i + 1 < tail.length) {
            i += 1;
            continue;
        }
        if (arg === '--json') {
            return { command, json: true };
        }
    }
    return { command, json: false };
}
function executeRiskCommand(tail) {
    let clear = false;
    for (const arg of tail) {
        if (arg === '--clear') {
            clear = true;
            continue;
        }
        die(`❌ risk 不支持参数: ${arg}\n用法: risk [--clear] [--json]`);
    }
    const path = getRiskStopFilePath();
    const status = readRiskStop();
    if (clear) {
        const previouslyBlocked = status.blocked;
        const cleared = clearRiskStop();
        const text = cleared
            ? `已清除本地风控停止记录（${path}）。清除仅是本地确认，不代表 BOSS 直聘已解除账号限制。`
            : '当前没有本地风控停止记录，无需清除。';
        return {
            text,
            data: {
                action: 'clear',
                cleared,
                previouslyBlocked,
                blocked: false,
                path,
            },
        };
    }
    if (!status.blocked) {
        return {
            text: `当前无本地风控停止记录（${path}）。`,
            data: {
                action: 'status',
                blocked: false,
                record: null,
                path,
            },
        };
    }
    if ('reason' in status) {
        return {
            text: `本地风控停止已激活：${status.reason}\n记录路径：${path}\n${RISK_STOP_HINT}`,
            data: {
                action: 'status',
                blocked: true,
                record: null,
                reason: status.reason,
                path,
            },
        };
    }
    const record = {
        version: status.version,
        stoppedAt: status.stoppedAt,
        command: status.command,
    };
    return {
        text: `本地风控停止已激活（命令：${record.command}，时间：${record.stoppedAt}）。\n记录路径：${path}\n${RISK_STOP_HINT}`,
        data: {
            action: 'status',
            blocked: true,
            record,
            path,
        },
    };
}
export async function executeCommandWithResult(rawArgv) {
    const argv = normalizeCliArgv(rawArgv);
    if (argv.length === 0) {
        die('❌ 空命令');
    }
    const cmd = normalizeSubcommand(argv[0]);
    const { json, args: tail } = extractJsonFlag(cmd, argv.slice(1));
    configureHeadlessForCommand(cmd);
    if (cmd === 'risk') {
        const result = executeRiskCommand(tail);
        return { command: cmd, json, text: result.text, data: result.data };
    }
    if (cmd === '_baidu-keys') {
        const { rest, opts } = parseOpts(tail);
        let apiKey = (opts['api-key'] ?? opts.apikey ?? '').trim();
        let secretKey = (opts['secret-key'] ?? opts.secretkey ?? '').trim();
        if (!apiKey && rest.length >= 2) {
            apiKey = rest[0].trim();
            secretKey = rest.slice(1).join(' ').trim();
        }
        if (!apiKey || !secretKey) {
            die('❌ 用法: _baidu-keys --api-key <KEY> --secret-key <SECRET>\n    或: _baidu-keys <KEY> <SECRET>（本命令不在 help 中列出）');
        }
        const text = await implSetBaiduCredentials(apiKey, secretKey);
        return { command: cmd, json, text, data: { message: text } };
    }
    if (cmd === 'login') {
        const text = await implLogin();
        return { command: cmd, json, text, data: { message: text } };
    }
    if (cmd === 'reload') {
        if (tail.length > 0)
            die('用法: reload');
        const text = await runReload();
        return { command: cmd, json, text, data: { message: text } };
    }
    if (cmd === 'shutdown') {
        const headless = await probeRemoteHeadless();
        if (headless === null) {
            const text = `没有在跑的 Boss 浏览器（端口 ${REMOTE_DEBUGGING_PORT} 无响应），无需关闭`;
            return { command: cmd, json, text, data: { closed: false, running: false, message: text } };
        }
        await detachBrowserSession();
        const closed = await closeRemoteBrowser();
        const text = closed
            ? `已关闭 Boss 浏览器（${headless ? '无头' : '有头'}，端口 ${REMOTE_DEBUGGING_PORT}）。登录态已保留，下条命令会自动重新拉起。`
            : `关闭失败：端口 ${REMOTE_DEBUGGING_PORT} 上的浏览器没有响应关闭请求，可手动结束该 Chrome 主进程。`;
        return { command: cmd, json, text, data: { closed, running: true, headless, message: text } };
    }
    if (cmd === 'update') {
        const { rest, opts, flags } = parseOpts(tail);
        if (rest.length > 0 || Object.keys(opts).length > 0 || flags.size > 0) {
            die('❌ 用法: update');
        }
        const text = await runPackageUpdate();
        return { command: cmd, json, text, data: { message: text } };
    }
    if (cmd === 'list') {
        const { rest, flags, opts } = parseOpts(tail);
        const usage = '❌ 用法: list [--unread] [--all | --limit <数量>] [--tab <全部|新招呼|沟通中|已约面>] [--json]';
        if (rest.length > 0) {
            die(usage);
        }
        if (flags.has('limit')) {
            die(`❌ list --limit 需要提供正整数。\n${usage}`);
        }
        if (flags.has('tab')) {
            die(`❌ list --tab 需要提供分类名称（${CHAT_LIST_TABS.join(' / ')}）。\n${usage}`);
        }
        const allowedFlags = new Set(['unread', 'all']);
        const badFlags = Array.from(flags).filter((f) => !allowedFlags.has(f));
        if (badFlags.length > 0) {
            die(`❌ list 不支持参数: --${badFlags.join(', --')}\n${usage}`);
        }
        const allowedOpts = new Set(['limit', 'tab']);
        const badOpts = Object.keys(opts).filter((k) => !allowedOpts.has(k));
        if (badOpts.length > 0) {
            die(`❌ list 不支持参数: --${badOpts.join(', --')}\n${usage}`);
        }
        const hasAll = flags.has('all');
        const hasLimit = Object.hasOwn(opts, 'limit');
        if (hasAll && hasLimit) {
            die(`❌ list 中 --all 与 --limit 不能同时使用。\n${usage}`);
        }
        const listOpts = {};
        if (hasAll) {
            listOpts.mode = { kind: 'all' };
        }
        else if (hasLimit) {
            const rawLimit = opts.limit.trim();
            const limitNum = Number(rawLimit);
            if (!/^\d+$/.test(rawLimit) || !Number.isSafeInteger(limitNum) || limitNum < 1) {
                die(`❌ list --limit 必须是大于等于 1 的整数，当前值: ${opts.limit || '空'}`);
            }
            listOpts.mode = { kind: 'limit', limit: limitNum };
        }
        if (Object.hasOwn(opts, 'tab')) {
            const tab = parseChatListTab(opts.tab);
            if (!tab) {
                die(`❌ list --tab 仅支持 ${CHAT_LIST_TABS.join(' / ')}，当前值: ${opts.tab?.trim() || '空'}`);
            }
            listOpts.tab = tab;
        }
        if (!json) {
            const text = flags.has('unread')
                ? await implListUnreadCandidates(listOpts)
                : await implListCandidates(listOpts);
            return { command: cmd, json, text, data: null };
        }
        const result = flags.has('unread')
            ? await implListUnreadCandidatesResult(listOpts)
            : await implListCandidatesResult(listOpts);
        return { command: cmd, json, text: result.text, data: result.data };
    }
    if (cmd === 'chat') {
        const { rest, flags, opts } = parseOpts(tail);
        const nameArg = rest.join(' ').trim();
        if ((opts.action ?? '').trim().length > 0 || (opts.remark ?? '').trim().length > 0) {
            die('❌ chat 不再支持 --action/--remark。请改用: action <操作> [--remark <备注>]');
        }
        const allowedOpts = new Set(['index', 'i', 'action', 'remark']);
        const unsupportedOpts = Object.keys(opts).filter((key) => !allowedOpts.has(key));
        if (unsupportedOpts.length > 0) {
            die(`❌ chat 不支持参数: --${unsupportedOpts.join(', --')}`);
        }
        const exact = flags.has('strict');
        const indexRaw = (opts.index ?? opts.i ?? '').trim();
        if (indexRaw) {
            const index = Number(indexRaw);
            if (!Number.isInteger(index) || index < 1) {
                die(`❌ chat --index 必须是从 1 开始的整数，当前值: ${indexRaw}`);
            }
            const openOpts = {
                index,
                unreadOnly: flags.has('unread'),
                expectedName: nameArg || undefined,
                exact,
            };
            if (!json) {
                const text = await implOpenChatByIndex(openOpts);
                return { command: cmd, json, text, data: null };
            }
            const result = await implOpenChatByIndexResult(openOpts);
            return { command: cmd, json, text: result.text, data: result.data };
        }
        if (flags.has('unread')) {
            die('❌ chat 只有配合 --index 时才支持 --unread。用法: chat --index <序号> --unread');
        }
        if (!nameArg) {
            die('❌ 用法: chat <姓名> [--strict]；或 chat [姓名] --index <序号> [--unread]');
        }
        if (!json) {
            const text = await implOpenChat(nameArg, exact);
            return { command: cmd, json, text, data: null };
        }
        const result = await implOpenChatResult(nameArg, exact);
        return { command: cmd, json, text: result.text, data: result.data };
    }
    if (cmd === 'action') {
        const { rest, opts } = parseOpts(tail);
        const raw = (rest[0] ?? opts.type ?? opts.action ?? '').trim().toLowerCase();
        const actionMap = {
            resume: 'resume',
            'not-fit': 'not-fit',
            remark: 'remark',
            'agree-resume': 'agree-resume',
            'request-attachment-resume': 'request-attachment-resume',
            'ask-attachment-resume': 'request-attachment-resume',
            'ask-resume': 'request-attachment-resume',
            history: 'history',
            'chat-history': 'history',
            wechat: 'exchange-wechat',
            'exchange-wechat': 'exchange-wechat',
        };
        const action = actionMap[raw];
        if (!action) {
            die('❌ 用法: action <resume|not-fit|remark|agree-resume|request-attachment-resume|history|wechat> [--remark <备注>]');
        }
        const remark = (opts.remark ?? '').trim();
        if (action === 'remark' && !remark) {
            die('❌ 当操作为 remark 时，必须提供 --remark <备注内容>。');
        }
        if (!json) {
            const text = await implChatAction({ action, remark });
            return { command: cmd, json, text, data: null };
        }
        const result = await implChatActionResult({ action, remark });
        return { command: cmd, json, text: result.text, data: result.data };
    }
    if (cmd === 'send') {
        const { flags, opts } = parseOpts(tail);
        const textArg = opts.text?.trim() || opts.t?.trim() || '';
        if (!textArg) {
            die('❌ 用法: send [--text <消息>] [-t <消息>] [--request-resume]');
        }
        const requestResume = flags.has('request-resume');
        if (!json) {
            const text = await implSendMessage({ text: textArg, requestResume });
            return { command: cmd, json, text, data: null };
        }
        const result = await implSendMessageResult({ text: textArg, requestResume });
        return { command: cmd, json, text: result.text, data: result.data };
    }
    if (cmd === 'positions') {
        const { rest, opts, flags } = parseOpts(tail);
        if (rest.length > 0 || Object.keys(opts).length > 0 || flags.size > 0) {
            die('❌ 用法: positions [--json]');
        }
        if (!json) {
            const text = await implListPositions();
            return { command: cmd, json, text, data: null };
        }
        const result = await implListPositionsResult();
        return { command: cmd, json, text: result.text, data: result.data };
    }
    if (cmd === 'jd') {
        const { flags, opts, rest } = parseOpts(tail);
        if (flags.has('detail')) {
            die('❌ jd 不再支持 --detail。请使用: jd <name>');
        }
        if (flags.size > 0) {
            const unsupportedFlags = Array.from(flags).join(', --');
            die(`❌ jd 不支持参数: --${unsupportedFlags}`);
        }
        const detailName = rest.join(' ').trim();
        if (!detailName) {
            die('❌ 用法: jd <name>');
        }
        const unknownOpts = Object.keys(opts);
        if (unknownOpts.length > 0) {
            die(`❌ jd 不支持参数: --${unknownOpts.join(', --')}`);
        }
        if (!json) {
            const text = await implListPositionsWithOptions({ detail: true, name: detailName });
            return { command: cmd, json, text, data: null };
        }
        const result = await implListPositionsWithOptionsResult({ detail: true, name: detailName });
        return { command: cmd, json, text: result.text, data: result.data };
    }
    if (cmd === 'deep-search' || cmd === 'deepsearch') {
        const text = await implBossSearch(parseDeepSearchArgs(tail));
        return { command: cmd, json, text, data: { message: text } };
    }
    if (cmd === 'search') {
        const allowedFlags = new Set(['exclude-viewed', 'exclude-colleague-exchange']);
        const { rest, opts, flags } = parseOpts(tail, allowedFlags);
        const usage = '❌ 用法: search [关键词] [--job <岗位关键字>] [--city <城市>] [--degree <学历>|--degree-range <下限-上限>] [--school <院校要求,逗号分隔>] [--exp <经验要求>|--exp-range <下限-上限>] [--age <年龄要求>|--age-range <下限-上限>] [--status <求职状态,逗号分隔>] [--job-hop <跳槽频率>] [--major <专业,逗号分隔>] [--exclude-viewed] [--exclude-colleague-exchange]';
        const badFlags = Array.from(flags).filter((f) => !allowedFlags.has(f));
        if (badFlags.length > 0) {
            die(usage);
        }
        const allowed = new Set([
            'job',
            'city',
            'degree',
            'degree-range',
            'school',
            'exp',
            'exp-range',
            'age',
            'age-range',
            'status',
            'job-hop',
            'major',
        ]);
        const extraOpts = Object.keys(opts).filter((k) => !allowed.has(k));
        if (extraOpts.length > 0) {
            die(usage);
        }
        const keyword = rest.join(' ').trim();
        const searchOpts = {
            keyword: keyword || undefined,
            jobKeyword: opts.job?.trim() || undefined,
            city: opts.city?.trim() || undefined,
            degree: opts.degree?.trim() || undefined,
            degreeRange: opts['degree-range']?.trim() || undefined,
            schools: parseFilterLabels(opts.school),
            exp: opts.exp?.trim() || undefined,
            expRange: opts['exp-range']?.trim() || undefined,
            age: opts.age?.trim() || undefined,
            ageRange: opts['age-range']?.trim() || undefined,
            status: parseFilterLabels(opts.status),
            jobHop: opts['job-hop']?.trim() || undefined,
            majors: parseFilterLabels(opts.major),
            excludeViewed: flags.has('exclude-viewed'),
            excludeColleagueExchange: flags.has('exclude-colleague-exchange'),
        };
        if (!json) {
            const text = await implNormalSearch(searchOpts);
            return { command: cmd, json, text, data: null };
        }
        const result = await implNormalSearchResult(searchOpts);
        return { command: cmd, json, text: result.text, data: result.data };
    }
    if (cmd === 'favorite') {
        const names = [];
        let list = false;
        let remove = false;
        let candidateIndex;
        for (let i = 0; i < tail.length; i++) {
            const arg = tail[i];
            if (arg === '--list') {
                list = true;
            }
            else if (arg === '--remove') {
                remove = true;
            }
            else if (arg === '--index' || arg.startsWith('--index=')) {
                if (candidateIndex !== undefined)
                    die('favorite 不支持重复 --index。');
                const raw = arg === '--index' ? tail[++i] : arg.slice('--index='.length);
                const value = Number(raw);
                if (raw === undefined || !/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 1) {
                    die(`favorite --index 必须是从 1 开始的整数，当前值: ${raw ?? '缺失'}`);
                }
                candidateIndex = value;
            }
            else if (arg.startsWith('-')) {
                die(`favorite 不支持参数: ${arg}`);
            }
            else {
                names.push(arg);
            }
        }
        const candidateTarget = names.join(' ').trim();
        if (list) {
            if (candidateTarget || candidateIndex !== undefined || remove) {
                die('favorite --list 不能与姓名、--index 或 --remove 同时使用。');
            }
            if (!json) {
                const text = await runFavorite({ kind: 'list' });
                return { command: cmd, json, text, data: null };
            }
            const result = await runFavoriteResult({ kind: 'list' });
            return { command: cmd, json, text: result.text, data: result.data };
        }
        if (!candidateTarget && candidateIndex === undefined) {
            die('用法: favorite [姓名] --index <序号> [--remove]；或 favorite --list');
        }
        const favoriteCmd = { kind: 'set', candidateTarget, candidateIndex, desired: remove ? 'unsaved' : 'saved' };
        if (!json) {
            const text = await runFavorite(favoriteCmd);
            return { command: cmd, json, text, data: null };
        }
        const result = await runFavoriteResult(favoriteCmd);
        return { command: cmd, json, text: result.text, data: result.data };
    }
    if (cmd === 'preview' || cmd === 'greet') {
        const indexes = tail.filter(a => /^--(?:index|i)(?:=|$)/.test(a));
        const refs = tail.filter(a => /^--snapshot-ref(?:=|$)/.test(a));
        if (indexes.length > 1 || refs.length > 1)
            die(cmd + ' 不允许重复定位参数。');
        if (refs.length || (cmd === 'greet' && indexes.length)) {
            const { opts } = parseOpts(tail);
            if (!opts['snapshot-ref']?.trim() || !/^[1-9][0-9]*$/.test(opts.index ?? opts.i ?? '')) {
                die(cmd + ' 搜索池需要原 --index 和 --snapshot-ref。');
            }
        }
    }
    if (cmd === 'preview') {
        const { rest, opts, flags } = parseOpts(tail);
        if (flags.size > 0) {
            die('❌ preview 不支持该 flag');
        }
        const unsupportedOpts = Object.keys(opts).filter((key) => key !== 'index' && key !== 'snapshot-ref');
        if (unsupportedOpts.length > 0) {
            die(`❌ preview 不支持: --${unsupportedOpts[0]}`);
        }
        const candidateTarget = rest.join(' ').trim();
        const indexRaw = opts.index;
        const candidateIndex = indexRaw === undefined ? undefined : Number(indexRaw);
        if (candidateIndex !== undefined && (!Number.isSafeInteger(candidateIndex) || candidateIndex < 1)) {
            die(`❌ preview --index 必须是从 1 开始的整数，当前值: ${indexRaw}`);
        }
        if (!candidateTarget && candidateIndex === undefined) {
            die('❌ 用法: preview <姓名> 或 preview [姓名] --index <序号>');
        }
        const previewOpts = { candidateTarget, candidateIndex, snapshotRef: opts['snapshot-ref'] };
        if (!json) {
            const text = await implPreview(previewOpts);
            return { command: cmd, json, text, data: null };
        }
        const result = await implPreviewResult(previewOpts);
        return { command: cmd, json, text: result.text, data: result.data };
    }
    if (cmd === 'recommend') {
        const { rest, opts, flags } = parseOpts(tail);
        if (rest[0] === 'preview') {
            die('❌ 请改用: boss preview <姓名>（已不再使用 recommend preview）');
        }
        if (Object.keys(opts).length > 0 || flags.size > 0) {
            die('❌ 用法: recommend [岗位关键字]');
        }
        const jobKeyword = rest.join(' ').trim();
        if (!json) {
            const text = await implRecommend(jobKeyword || undefined);
            return { command: cmd, json, text, data: null };
        }
        const result = await implRecommendResult(jobKeyword || undefined);
        return { command: cmd, json, text: result.text, data: result.data };
    }
    if (cmd === 'greet') {
        const { rest, opts, flags } = parseOpts(tail);
        const usage = '❌ 用法: greet <姓名> [--job <岗位关键字>]；搜索池: greet [关键词] --index <序号> --snapshot-ref <引用> [--dry-run]';
        const allowedFlags = new Set(['dry-run', 'dryrun']);
        const badFlags = Array.from(flags).filter((f) => !allowedFlags.has(f));
        if (badFlags.length > 0) {
            die(usage);
        }
        const jobKeyword = opts.job?.trim();
        const extraOpts = Object.keys(opts).filter((k) => k !== 'job' && k !== 'index' && k !== 'i' && k !== 'snapshot-ref');
        if (extraOpts.length > 0) {
            die(usage);
        }
        const indexRaw = (opts.index ?? opts.i ?? '').trim();
        let index;
        if (indexRaw) {
            const n = Number(indexRaw);
            if (!Number.isInteger(n) || n < 1) {
                die(`❌ greet --index 必须是从 1 开始的整数，当前值: ${indexRaw}`);
            }
            index = n;
        }
        const target = rest.join(' ').trim();
        if (!target && index === undefined) {
            die(usage);
        }
        const greetOpts = {
            candidateTarget: target,
            snapshotRef: opts['snapshot-ref'],
            jobKeyword: jobKeyword || undefined,
            index,
            dryRun: flags.has('dry-run') || flags.has('dryrun'),
        };
        if (!json) {
            const text = await implRecommendGreet(greetOpts);
            return { command: cmd, json, text, data: null };
        }
        const result = await implRecommendGreetResult(greetOpts);
        return { command: cmd, json, text: result.text, data: result.data };
    }
    die(`❌ 未知命令 “${argv[0]}”。输入 help 查看用法。`);
}
export async function executeCommand(argv) {
    return (await executeCommandWithResult(argv)).text;
}
export async function runOneCommand(argv, executor = executeCommandWithResult) {
    if (argv.length === 0) {
        return;
    }
    const { command, json: jsonMode } = peekCommandAndJsonMode(argv);
    const gated = RISK_STOP_GATED_COMMANDS.has(command);
    let admitted = false;
    try {
        if (gated) {
            assertRiskStopAllowed();
            admitted = true;
        }
        const result = await executor(argv);
        if (result.json) {
            console.log(JSON.stringify(buildSuccessEnvelope(result.command, result.data)));
        }
        else {
            printStdout(result.text);
        }
    }
    catch (e) {
        const classified = classifyCliError(e);
        if (admitted && classified.isRiskError) {
            try {
                recordRiskStop(command);
            }
            catch (writeError) {
                console.error('本地风控停止记录保存失败，停止状态未能持久保存，请勿继续自动化:', writeError instanceof Error ? writeError.message : String(writeError));
            }
        }
        if (jsonMode) {
            console.log(JSON.stringify(buildErrorEnvelope(command, classified)));
        }
        else {
            console.error(classified.message);
        }
        process.exitCode = classified.exitCode;
    }
}
async function runInteractiveLoop() {
    const rl = createInterface({ input, output, terminal: true });
    await printPackageUpdateNoticeIfDue();
    printBossInteractiveBanner();
    try {
        for (;;) {
            let line;
            try {
                line = await rl.question('boss> ');
            }
            catch (e) {
                if (isReadlineAbortError(e)) {
                    break;
                }
                throw e;
            }
            const trimmed = line.trim();
            if (!trimmed) {
                continue;
            }
            if (/^(exit|quit)$/i.test(trimmed)) {
                break;
            }
            if (/^help$/i.test(trimmed)) {
                printHelp();
                continue;
            }
            if (/^(version|ver)$/i.test(trimmed) || /^(-v|--version)$/.test(trimmed)) {
                await printVersionInfo();
                continue;
            }
            const argv = splitShellLine(trimmed);
            try {
                const stopSpinner = startProcessingSpinner();
                const text = await executeCommand(argv).finally(() => {
                    stopSpinner();
                });
                printStdout(text);
            }
            catch (e) {
                console.error(e instanceof Error ? e.message : e);
            }
        }
    }
    finally {
        rl.close();
        await detachBrowserSession();
    }
}
export async function runCli(argv) {
    if (argv.length === 0) {
        if (process.env.npm_lifecycle_event === 'dev') {
            await runInteractiveLoop();
        }
        else {
            console.error('❌ 生产环境不支持交互模式。请使用 boss --help 查看可用命令。');
            process.exit(1);
        }
        return;
    }
    if (argv[0] === 'version' ||
        argv[0] === 'ver' ||
        argv[0] === '-v' ||
        argv[0] === '--version') {
        await printVersionInfo();
        return;
    }
    if (normalizeSubcommand(argv[0] ?? '') !== 'update') {
        await printPackageUpdateNoticeIfDue();
    }
    if (argv[0] === 'help' || argv[0] === '--help' || argv[0] === '-h') {
        printHelp();
        return;
    }
    const { command: normalizedCommand, json: jsonMode } = peekCommandAndJsonMode(argv);
    if (normalizedCommand === 'risk') {
        await runOneCommand(argv);
        return;
    }
    try {
        acquireBusyLock(normalizedCommand || (argv[0] ?? ''));
    }
    catch (error) {
        const classified = classifyCliError(error);
        if (jsonMode) {
            console.log(JSON.stringify(buildErrorEnvelope(normalizedCommand, classified)));
        }
        else {
            console.error(classified.message);
        }
        process.exitCode = classified.exitCode;
        return;
    }
    try {
        await runOneCommand(argv);
    }
    finally {
        try {
            await cleanupAfterCommand(normalizedCommand || (argv[0] ?? ''), true);
        }
        catch (error) {
            console.error('[boss-cli] 断开 CDP 失败，先核对本次操作结果再继续。', error);
            if (!process.exitCode) {
                process.exitCode = 1;
            }
        }
        finally {
            releaseBusyLock();
        }
    }
}
//# sourceMappingURL=cliRouter.js.map