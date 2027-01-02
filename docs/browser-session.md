# 浏览器连接与会话管理

## 连接和复用

`src/browser/cdp_browser.ts` 探测本机调试端口（默认 53470，`BOSS_BROWSER_REMOTE_DEBUGGING_PORT` 可覆盖）的 `/json/version`。只有本机明确拒绝连接时才按空闲端口处理。超时、重定向、响应异常或无法核实浏览器身份都会停止。普通 spawn 只接受本次子进程日志给出的本机调试地址。Windows 默认通过 WMI 创建进程后轮询端口，再用 PowerShell 的 `Get-NetTCPConnection` 核对本机监听进程与本次 WMI 返回的进程一致，复查端点未变。进程已创建但核验失败时不重复启动，请手动退出原浏览器后再排查监听查询权限。创建失败的边界见 [AGENTS](../AGENTS.md)。WASM 默认开启，只有 `BOSS_BROWSER_DISABLE_WASM=true` 或 `1` 才禁用。

CLI 在持有两把资源锁、成功连接本次启动的浏览器后，将端口、规范化数据根和本机浏览器 WebSocket 端点（含本次实例 UUID）的联合 SHA-256 摘要登记到 `~/.boss-cli/.cache/boss-browser-<端口摘要>.sha256`。登记不含明文调试地址、目录或凭据。普通命令和交互命令断开后保留登记。复用和关闭前都要用当前端点重新核验，关闭成功后清除登记。仅端口相同、目录相同或有历史登记都不足以授权。

WMI 只有在 PowerShell 未能启动或明确返回创建失败时才按既有规则告警并改用一次普通启动。创建结果不明或已创建后发生错误时，不再启动第二次。启动超时、探测或归属核验失败、连接失败、登记失败时，在资源锁内清理。连接失败不会发布登记，登记失败只清理本次临时文件。已连接本次新实例时先限时请求关闭，失败且仍连接则限时断开。普通子进程可通过本次创建的句柄请求终止，WMI 返回的 PID 仅用于检查存活，不用它结束进程。

清理时收到发信号成功的返回值仍须等待实际退出。普通子进程检查退出码或退出信号，WMI 只将系统明确报告该 PID 不存在视为已退出。等待结束仍不能确认时，保留两把资源锁与占用提示，阻止后续命令和交互重入。不能仅凭进程查询失败或经过一段时间放行。核实归属、确认浏览器已退出后再按 [README](../README.md#浏览器锁不可用) 人工处理。

`/json/version` 没有实际数据目录，无法据此安全接管未登记的外部或旧版实例。此前按端口直接复用或关闭的行为已停止。换目录前用原配置运行 `boss shutdown`。登记不匹配时，恢复原配置后重试，或保存工作并手动退出原浏览器。确认端口空闲后再运行 `boss login` 或原只读命令，新实例会重新登记。不要手工伪造登记，也不要重放未确认的写操作。

有效的 `BOSS_BROWSER_HEADLESS` 优先于 `RECRUIT_BROWSER_HIDDEN`，默认有头。无头虚拟屏的 workAreaTop、Bottom、Left、Right 必须分别传参，合并为 workArea 会导致启动失败。模式变化须先 `boss shutdown`，普通命令只断开 CDP，保留 profile。`login` 通过远端 User-Agent 的 HeadlessChrome 标识判断是否需重启为有头，不能依赖新 CLI 进程的内存状态。

## 跨进程互斥

常规页面、登录和关闭浏览器进入同一会话锁，按端口、用户数据目录的顺序取锁。首次探测、启动、重连、页面检查、上下文重试和 CDP 清理都在锁内。交互模式每条浏览器命令结束即断开，保留窗口。命令缺参、帮助、版本、更新和命中 JD 缓存等本地路径不占用浏览器。

端口沿用 CDP 模块初始化时读取的进程环境变量 `BOSS_BROWSER_REMOTE_DEBUGGING_PORT`，十进制 parseInt 结果不在 1–65535 时用 53470。请在启动 CLI 前设好端口。数据根取 `BOSS_BROWSER_USER_DATA_DIR`，空值用 `~/.boss-cli/.cache/browser-data`，锁和启动器都使用同一绝对路径，已有祖先解析到真实目录，尚不存在的各段按原顺序拼接。Windows 在首次探测前拒绝带尾点或尾空格的目录段（保留 `.` 和 `..` 的路径语义）。会话中切换数据目录会停止复用和重连。锁键在 Windows 忽略大小写，macOS 按不区分大小写和规范等价处理。Chrome 的单例范围是整个用户数据目录，`BOSS_BROWSER_PROFILE_DIRECTORY` 只选择其下的子配置。

`~/.recruit-browser/` 中的 `boss-port-<摘要>.lock` 和 `boss-profile-<摘要>.lock` 以独占建目录取得。创建 owner 失败时，核对本次目录和已独占创建的文件身份，只回滚可确认归属的项。正常释放也先核对身份，只删除本次唯一的 owner 文件，再移除空目录。断开或关闭失败且 CDP 仍连接时，保留资源锁和提示，禁止继续操作。任何已有目录或旧版 `session.lock` 都需核实，不按时间、PID 或解析结果回收。锁名中的 SHA-256 摘要避免直接写入路径和端口，不提供保密保证。

兼容提示 `boss.busy.json` 的 `pid`、`command`、`startedAt` 代表最近登记且尚未释放的任务，`owner` 标识本轮，`others` 保存其他实例。短时的 `boss-hint.lock` 只串行化提示更新，最多等待 3 秒，超时不接管。提示不参与资源冲突判断。异常中断后的人工核对与隔离步骤见 [README](../README.md#浏览器锁不可用)。

## 选页和导航

`src/browser/browser_session.ts` 维护连接和页面引用。`src/common/boss_session_page.ts` 在业务回调前安装页面守卫并按命令检查主壳、风险状态和侧栏。普通命令默认不前置，显式 `BOSS_BROWSER_NO_FOREGROUND=false` 仍尊重最小化状态。已在主壳时保留子页，需要主壳且未在其中时才进入沟通页。各命令的当前位置限制见 [URL 对照](boss-url-map.md)。

遇到登录、验证或熔断时停止操作并人工核对。离线测试只用临时 profile 和 CDP 管道，见 [verify](../.claude/skills/verify/SKILL.md)。
