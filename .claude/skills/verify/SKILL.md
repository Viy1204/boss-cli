---
name: verify
description: 离线验收 boss-cli 的真实命令入口、搜索快照、简历预览、打招呼确认层与收藏。改动 CLI、候选人定位、浏览器交互或复核误触风险时使用。
---

# boss-cli 离线验收

仅在 Windows 仓库根目录用本机 Node 22.22 或 24、随附 npm、已备好的可信依赖与本机 Edge。先检查 `package.json` 的生命周期、`src/cli/index.ts`、`tests/cli_help.test.mjs`、`tests/favorite.test.mjs` 和本次改动的进程、网络、文件副作用。发现新增外部入口或不明脚本就停止并报告。只运行已审计的可信代码。Node 公开 API 拦截和浏览器 NetLog 不提供操作系统级隔离，无法覆盖原生绑定或主动篡改拦截器。

严禁联网下载、安装更新、读取密钥或真实 `.env`、使用真实 Boss 或猎聘账号、候选人数据或生产锁、访问 OneDrive、常驻浏览器和 53470。不外发、不发布、不创建持久任务。不要裸跑业务命令、`version`、`shutdown`、OCR、抓站或部署脚本。仅用虚构页面与仓内前端静态归档。**试跑会点沟通入口**，不得用 `--dry-run` 推断没有副作用。

## 自检与执行

PowerShell 下先核对分支、改动和只读自检。依赖目录默认是本仓 `node_modules`，空工作树须将其改为已核验的本地依赖绝对路径。两个命令都可在 `$deps` 后显式指定浏览器可执行文件。自检失败就停，禁止安装、跳过或自动换浏览器。

```powershell
$deps = '.\node_modules'
git status --short --branch
git rev-parse HEAD
node .claude/skills/verify/verify.cjs doctor $deps
if ($LASTEXITCODE -ne 0) { throw 'doctor failed' }
node .claude/skills/verify/verify.cjs run $deps
if ($LASTEXITCODE -ne 0) { throw 'verify failed' }
```

`doctor` 只读核对包、脚本、依赖、编译范围与浏览器，对工作目录、依赖、临时目录和浏览器路径检查原路径与实际位置，拒绝 UNC、OneDrive 和目录联接。`run` 复制 `src/**/*` 下的 TS、TSX、MTS、CTS、声明和 JSON，以及测试、文档门禁输入、`scripts/check-comments.mjs` 枚举的自有源码和按日期找到的前端 manifest 与 raw JS。拒绝源文件硬链接、符号链接和越界编译输出。范围变化时先复查复制规则。临时副本 `npm run build` 成功，实际 `node dist/cli/index.js --help` 返回 0 并列出带引用的 greet 才算就绪。只执行新编译的代码。仓内分发用 `dist` 的 JS 与新产物逐文件比较，忽略换行差异。若有 `WARN`，须单列报告，源码通过不代表分发包通过。

## 用户路径与通过条件

下表的业务动作由助手及原有测试驱动，**不要在日常环境直接执行**。帮助和缺参走编译后的 CLI 入口。`run` 将 `route.test.mjs` 放入沙箱，用 `node --test route.test.mjs` 调用同一套编译后的 `runCli`、`implPreview` 和 `implRecommendGreet`，仅替换两个业务模块的 `withBossSessionPage`。独立无头浏览器用 CDP 管道，不监听端口。路由用例先设离线模式，唯一主文档请求由本地响应，其他请求拒绝。收藏页也拦截请求，推荐页用 data URL。未验证线上登录、平台状态或送达。

| 用户动作 | 在证据中核对 |
| --- | --- |
| 查看帮助，缺引用试跑 `greet --index 2 --dry-run` | `help.txt` 有行引用用法，`missing.txt` 退出 1 并要求原序号和引用，临时锁目录为空。 |
| 同名两行，按第二行原引用执行 `preview` 和 `greet --dry-run` | `restored.txt` 显示同一快照的 #2，实际截图恰好一份且 PNG 文件头正确，动作严格为 `preview-2,close,contact-2,cancel`，无确认、残层或遗留锁。 |
| 搜索后按行预览、试跑和确认 | `core.txt` 的“换轮后”覆盖旧引用、跨行和缺引用，预览和沟通均拒绝，无新增点击。“虚构搜索快照”两轮共 4 次入口、2 次取消、2 次虚构确认，无残留。 |
| 取消沟通或关闭详情 | 重复取消、遮挡取消时零点击，遮挡确认时零确认。延迟退场消失，停滞退场仅触发一次有效回调；无退场或回调已取消时只点一次、超时报错。 |
| 推荐选岗和同名收藏 | `full.txt` 中推荐列表异步就绪并回显岗位，收藏冲突零打开，指定第二行只打开该人，沟通计数为零。 |

## 故障、证据与清理

1. 内存哨兵检查同步与异步进程、环境剥离、变形浏览器路径、重复配置、调试端口、DNS、UDP、TCP、监听和 fetch。每次违规都须抛错、标记失败并留痕，捕获异常仍不能过关。另模拟前置 `skipped 0`、末尾截断及超时叠加清理失败。
2. 沙箱验证输入目录联接、文件硬链接和越界输出都会被拒绝。虚构的 `src/regression.mts` 和 `.cts` 不被任何文件引用，仍须在 `types-fault.txt` 各报一处 TS2322、退出 1。移除两项后重新构建须退出 0。
3. 只将临时编译副本 `dist/toolset/index.js` 的 `implRecommendGreet` 转发引用改为 `broken.ref`。`fault.txt` 必须仅一例失败、退出 1，报“快照引用与序号不匹配”，只出现预览和关闭。逐字恢复后重跑同例，`restored.txt` 必须 1 过、退出 0。
4. 再跑核心测试与全套 `npm test`（含 tsc）。全套须有独立的 `BOSS_DOCS_PASS` 和唯一的 `BOSS_COMMENTS_PASS` 计数行。只认 stdout 末尾连续完整的 Node 汇总，核对总数，正例须零失败、零取消、零跳过、零待办。异常时查对应阶段文本和退出码，不接受仅凭关键字或退出码判定成功。

`%TEMP%\boss-verify-<随机串>\report.txt` 记录命令、退出码、计数和清理结果。助手为各测试进程单独设置 HOME 和 USERPROFILE，预建 `AppData/Local`、`AppData/Roaming`，隔离临时目录与 npm 缓存，预置本地版本检查状态，把调试端口设为禁止访问的哨兵值 1。仅允许 npm 固定命令、Node 测试文件、离线帮助子命令、会话锁测试的固定假浏览器入口、必不存在的 WMI 测试桩和参数与本地 Puppeteer 默认值相符的无头管道实例。核验子进程继承预加载及隔离环境。每阶段限时 240 秒，浏览器限时 120 秒。故障和恢复各至少 1 次、核心至少 2 次、全套至少 4 次启动，逐个配对启动、正常退出和 NetLog，TCP 尝试、socket 和 UDP 发送事件均须为零。

会话锁测试只准从 `tests/session_lock.test.mjs` 启动带固定 `--import` 预加载的编译 CLI。子进程用 IPC 取得虚构配置，切换到独立的临时 HOME 和工作目录。端口变体（含默认值）仅比对模拟启动参数。预加载拦截 dotenv、模拟启动和连接。仅对指定端口带 AbortSignal 的本地 CDP 版本探测返回模拟结果，唯一允许的附加选项是禁止重定向，其他请求保留门禁的拒绝、失败码和违规记录。单跑也安装同一门禁。核对竞争方四项计数全零，以及 owner 创建和部分写入失败的回滚、未知目录冻结、异常遗留、迟到释放、独立实例、路径别名、配置切换、断开失败且仍连接和缓存 JD。

常驻实例回归让独立 CLI 子进程共享虚构目录中的模拟端口状态，使用真实入口启动、登记、断开、复用和关闭。另测交互断开后换目录、外部实例、端口换实例、关停前换实例、无头登录切换和 WMI 监听者核验。身份不明时不得连接、操作或关闭，启动前即能识别的失配还须零启动。测试中的 WMI 创建与监听查询都由预加载模拟，不运行真实 PowerShell。

启动失败回归在同一假浏览器入口模拟 WMI 创建结果、启动超时、探测和监听归属错误、登记与连接失败，以及普通启动的终止信号和实际退出。通过 IPC 在发出信号或确认退出前暂停，竞争方须零操作。验证退出已确认时可重新进入，进程状态不明时两把锁和原占用提示保持冻结，连接失败不得发布登记。

测试负责关闭自己启动的浏览器。助手在 finally 先断开依赖联接，仅对 PID、程序、临时配置和 NetLog 均匹配的残留浏览器执行清理，仅在本轮配置目录的日志 PID、创建时间及浏览器父 PID 均匹配时关闭遗留的输入法子进程，再删除本次 scratch（含 PNG、profile、原始网络记录和副本）。主错误与清理异常同时发生时保留两者。确认报告末尾有 `scratch removed` 和 `PASS`、同目录各阶段证据仍在，再核对 `git status --short --branch`。意外中断时只处理命令行及 profile 路径均匹配本次目录的 PID，禁止按进程名清理，保留脱敏证据。

变更命令、测试或页面时，同步复核本表及 verify.cjs 中的断言。
