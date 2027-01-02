# 项目协作规则

## 基本原则

- 禁止添加任何回退逻辑（fallback）。
- 禁止添加掩盖根因的“胶水代码”。
- 默认采用单一路径、可预测行为；未经明确要求，不引入隐式分支。

## 失败处理

- 失败应直接暴露，不做静默兜底。
- 错误信息必须清晰、可定位，日志应包含关键上下文。
- 发现问题优先修复根因，不通过绕路方案规避。

### 唯一登记的例外

Windows 的 Job Object 可能在 CLI 退出时连带杀掉浏览器。仅 WMI 创建进程失败时，`warnBreakawayUnavailable()` 输出原因、影响与排查办法，再用普通 `spawn` 启动。硬失败会令所有依赖浏览器的命令不可用，迫使用户长期关闭隔离。进程已创建但端口未就绪时必须报错，禁止重复启动。`tests/breakaway_fallback.test.mjs` 用不存在的程序验证失败信息和告警，不验证真实启动。历史上关于特定机器 ReturnValue=2 的结论已撤回。

## 变更约束

- 小步修改，保持最小必要改动。
- 不在未被要求的范围内扩散改动。
- 规则优先级：用户明确要求 > 本文件约束。

## 文档索引

- 页面 URL、命令功能和当前位置要求记录在 `docs/boss-url-map.md`。
- 修改导航、命令入口、当前位置校验或 help 文案前，先查阅并同步更新该文档。

## 代码检查与格式化

提交前运行本地代码检查与格式化校验（已通过 Lefthook 在 `pre-commit` 自动拦截暂存区问题，并联动 `scripts/check-comments.mjs`）：

- `npm run lint`：运行 Biome 静态检查。
- `npm run format`：使用 Biome 自动格式化代码（2 空格缩进）。
- `npm run format:check`：校验格式漂移（不写入文件）。

## 浏览器与离线验证

浏览器默认有头，普通命令不主动前置，结束只断开 CDP。仅 `boss shutdown` 显式关闭，扫码登录可重启无头实例。环境变量、远端探测与启动限制见 [会话管理](docs/browser-session.md)。

按 [verify](.claude/skills/verify/SKILL.md) 离线验证。试跑会点击沟通入口，禁止用真实账号验证写操作。

## Puppeteer 脚本

`evaluate` / `waitForFunction` 只传字符串表达式，避免构建辅助符号（如 `__name`）泄漏。字符串走 Runtime.evaluate，额外参数会丢失，裸函数表达式又恒为真。将值用 `JSON.stringify` 内联后立即调用，等待选项只放第二参。

```ts
await frame.evaluate(`(() => ({ got: ${JSON.stringify(value)} }))()`);
```

## Landing 站点验证

修改 `landing/` 后，在提交 PR 前本地执行以下命令验证安装、代码检查、类型检查和构建：

```bash
cd landing
npm ci
npm run lint
npm run type-check
npm run build
```
