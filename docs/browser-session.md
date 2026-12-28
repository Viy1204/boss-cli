# 浏览器连接与会话管理

## 连接和复用

`src/browser/cdp_browser.ts` 探测本机调试端口（默认 53470，`BOSS_BROWSER_REMOTE_DEBUGGING_PORT` 可覆盖）的 `/json/version`，用返回的 WebSocket 地址复用实例。Windows 默认通过 WMI 创建进程后轮询端口，普通 spawn 从 stdout 或 stderr 读取地址。创建失败的边界见 [AGENTS](../AGENTS.md)。WASM 默认开启，只有 `BOSS_BROWSER_DISABLE_WASM=true` 或 `1` 才禁用。

有效的 `BOSS_BROWSER_HEADLESS` 优先于 `RECRUIT_BROWSER_HIDDEN`，默认有头。无头虚拟屏的 workAreaTop、Bottom、Left、Right 必须分别传参，合并为 workArea 会导致启动失败。模式变化须先 `boss shutdown`，普通命令只断开 CDP，保留 profile。`login` 通过远端 User-Agent 的 HeadlessChrome 标识判断是否需重启为有头，不能依赖新 CLI 进程的内存状态。

## 选页和导航

`src/browser/browser_session.ts` 维护连接和页面引用。`src/common/boss_session_page.ts` 在业务回调前安装页面守卫并按命令检查主壳、风险状态和侧栏。普通命令默认不前置，显式 `BOSS_BROWSER_NO_FOREGROUND=false` 仍尊重最小化状态。已在主壳时保留子页，需要主壳且未在其中时才进入沟通页。各命令的当前位置限制见 [URL 对照](boss-url-map.md)。

遇到登录、验证或熔断时停止操作并人工核对。离线测试只用临时 profile 和 CDP 管道，见 [verify](../.claude/skills/verify/SKILL.md)。
