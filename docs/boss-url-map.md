# Boss URL 与功能对照

本文件记录 boss-cli 已知页面 URL、对应命令和当前位置要求。修改页面导航、命令入口、help 或报错文案前，先对照这里，避免把某个命令改成隐式跳转或多路径兜底。

## 页面 URL

| URL / Path | 页面功能 | 相关命令 | 当前行为 |
| --- | --- | --- | --- |
| `https://www.zhipin.com/web/user/?ka=header-login` | 登录入口 | `boss login` | 打开可见登录页后立即返回，交还给人工扫码/验证；不等待或确认登录成功。已有无头实例时会关闭并以有头模式重启，保留浏览器数据目录。 |
| 当前 `/web/chat/*` | 已登录主壳页 | `boss reload` | 显式刷新当前主标签页，不接受参数；刷新前作废搜索 iframe 的旧快照，`load` 后校验仍在主壳且侧栏就绪。不主动关闭或新建浏览器、不导航至其他业务页、不执行查询。登录页、验证页、风险熔断或侧栏加载失败均拒绝成功输出。 |
| `/web/chat/index` | 沟通列表、候选人会话页 | `boss list [--unread] [--all \| --limit <数量>] [--tab <全部\|新招呼\|沟通中\|已约面>]`、`boss chat <姓名>`、`boss chat [姓名] --index <序号> [--unread]`、`boss send`、`boss action` | `list` / `chat` 会先检查当前位置，不在该页时直接进入；`list` 默认切回顶部「全部」分类并读取首屏虚拟窗口（不滚动），传 `--tab` 时先切到对应顶部分类（忽略括号数量后缀），传 `--all` 或 `--limit <数量>` 时向下滚动虚拟列表容器并等待触底懒加载、按 `data-id`（无 ID 时按复合文本）去重后返回扩展列表，再在客户端按未读角标过滤 `--unread`；`chat --index` 使用 `boss list` 输出的 1-based 序号，两者都从「全部」列表的非空姓名卡片编号，带 `--unread` 时按未读角标大于零筛选，不切平台未读页签；同时提供姓名时会校验序号对应候选人姓名，适合处理同名候选人；序号指当前加载窗口，不能沿用其他分类或滚动扩展后的序号，列表变化后应重新读取。`send` / `action` 要求当前会话已打开。 |
| `/web/chat/recommend` | 推荐候选人列表 | `boss recommend`、`boss preview <姓名>`、`boss preview [姓名] --index <序号>`、`boss greet <姓名>` | `recommend` 会先检查当前位置，不在该页时直接进入；以 `.candidate-card-wrap:not(.anonymous-geek-guide-card)` 为唯一候选根，不把外层 `.card-item` 重复计数，不把“热搜牛人推荐”跳转引导卡当作候选人。工作/教育从 `.work-exps` / `.edu-exps` 时间线读取日期、公司/岗位、院校/专业/学历，并纳入快照校验。`preview` 要求最近一次推荐列表快照有效，姓名须唯一匹配，或用全列表统一序号定位；`greet` 要求当前列表已加载，`greet --dry-run` 会在任何按钮点击前拒绝。 |
| `/web/chat/aiform` | 已下线的旧深度搜索 / Agent 搜索 | `boss deep-search`；`preview` / `greet` 的旧页分支 | **暂不可用**。实现仍导航到此路径并依赖旧表单、iframe 和候选列表；命令入口与旧参数保留，不代表新版已适配。旧页 `preview` / `greet` 分支也不代表可用能力。 |
| `/web/chat/search/ai` | 新版深度搜索 | 暂无已适配命令 | CLI 尚未适配，`deep-search`、`preview`、`greet` 均不能据此使用新版深度搜索；需要时在网页端人工操作。 |
| `/web/chat/search` | 常规搜索 | `boss search [关键词] [--job] [--city] [--degree\|--degree-range] [--school] [--exp\|--exp-range] [--age\|--age-range] [--status] [--job-hop] [--major] [--exclude-viewed] [--exclude-colleague-exchange]`、`boss preview [姓名] --index <序号> --snapshot-ref <引用>`、`boss greet [关键词] --index <序号> --snapshot-ref <引用> [--job] [--dry-run]` | `search` 会先检查当前位置，不在该页时只点击已观测的侧栏 `.menu-geeksearch a[ka="menu-geek-search"]`，不使用 goto 重载或导航回退；带关键词时填入搜索框并回车搜索；**有关键词时先检查并清除旧筛选（含两个排除复选框），再按本次参数重设；无残留不重复点击 `.reset-btn`**，筛选条件不跨命令粘连；`--exclude-viewed` 勾选「过滤近14天查看」（`label[ka="search_change_view_resume"]`，校验请求 `viewResume=1`），`--exclude-colleague-exchange` 勾选「近30天未和同事交换简历」（`label[ka="search_change_exchange_resume"]`，校验请求 `exchangeResume=1`）；有关键词时不传 `--job` 切「不限职位」；城市不在清空范围内（换岗位时平台可能清除）；学历 / 经验 / 年龄是三个独立的单选块（`.degree-ui` / `.exp-list-ui` / `.age-list-ui`，都**不在**「其他筛选」里），院校是多选（`.school-ui`），学历/经验/年龄的「自定义」区间走 `--degree-range` / `--exp-range`（拖 `.experience-select-custom-slider` 的双手柄滑块，按 hidden 的 `min,max` 档位校验纠偏）/ `--age-range`（`.age-custom` 两个下拉，值在 hidden 上：普通年龄存数字、46岁+ 存 10000、不限存 -1）；滑块拖完一律按 hidden 真实档位校验纠偏，且不许拖过对面手柄（两手柄重叠会让按下标取手柄失准）；结果标题里的条件全部实时读页面，不打入参；`preview` 要求提供原序号和快照引用，当前已在该页且最近一次搜索快照有效，复用搜索的唯一匹配与身份校验，仅以姓名匹配，不用摘要代替姓名，只点击目标姓名入口，不支持 `--job`。 |
| `/web/chat/interaction` | 互动候选人列表中的「收藏牛人」 | `boss favorite --list`、`boss favorite [姓名] --index <序号> [--remove]` | `--list` 点击已观测的侧栏 `.menu-list a[href^="/web/chat/interaction"]` 进入，再点击 `interactionFrame` 中 `li.tab-item[title="收藏牛人"]` 刷新。已选中时也点击刷新，不读取旧缓存。仅从该标签读取当前已加载结果，创建独立收藏快照；设置或取消要求当前已在该页且快照有效，不自动导航。 |
| `/web/chat/job/list` | 职位管理列表 | `boss positions`、`boss jd <name>` | `positions` 或未命中本地缓存的 `jd` 只点击唯一且未被遮挡的侧栏菜单，忽略无效、跨域和脚本链接，匹配与等待均保留根路径并忽略尾斜杠，进入职位管理页后读取，失败不再直接跳转；`jd` 缓存位于 `~/.boss-cli/jd/`，命中时直接返回文件内容，不连接浏览器或导航。当前列表 frame 为 `/web/frame/job_v2/list`，卡片根为 `.job-item-container`。只匹配该 frame URL，不扫描后台搜索 frame。统计大于零但卡片未加载、或主页面已离开职位页时拒绝成功输出。 |

## 约定

- 当前 URL 校验优先于 DOM 猜测。命令依赖特定页面时，先检查 path，再执行页面读取或点击。
- 不为高风险操作添加隐式兜底跳转。需要用户处于特定页面的命令，应直接报出当前 URL 与目标 URL。
- 页面入口发生变化时，同步更新本文件和相关命令 help 文案。

## CLI 帮助与本地行为

- 安装后的 `boss` 无参数会报错退出；交互模式仅由源码开发命令 `npm run dev` 启动，输入 `exit` / `quit` 或按 Ctrl+C 结束。`boss help`、`boss --help`、`boss -h` 输出同一份帮助。
- `version` 显示当前安装包名和版本并检查 npm；`update` 通过 npm 全局更新当前安装包，本 fork 为 `@viyzhu/boss-cli-fork`。
- 浏览器默认有头且跨命令常驻。`BOSS_BROWSER_HEADLESS` 的有效值优先于 `RECRUIT_BROWSER_HIDDEN`；修改配置不影响已运行的实例，须先 `boss shutdown` 再执行下一条业务命令。`shutdown` 保留浏览器数据目录，登录是否仍有效以平台为准。
- 普通会话（含 `list --unread`）默认不主动前置窗口，与有头模式独立。`BOSS_BROWSER_NO_FOREGROUND` 未设置、为空或为未识别值时保持默认不前置；显式 `false`（`0` / `no` / `n`）可恢复前置请求，但仍不拉起已最小化窗口。登录保留显式唤起，简历截图仍可能临时恢复窗口，首次启动浏览器也可能显示窗口。
- `jd` 先按请求名称查找 `~/.boss-cli/jd/` 下的 Markdown 缓存，命中即返回；无过期时间或刷新参数。`reload` 不更新 JD 缓存。
- `action resume` 和 `preview` 直接读取在线简历，无须先索要附件或等对方回复；推荐/搜索预览也无须先 `greet`。默认保存 PNG 并输出截图路径，目录为 `~/.boss-cli/.cache/resume-screenshots/`。OCR 默认关闭，显式设置 `BOSS_RESUME_OCR=1` 并配置百度密钥后才启用；OCR 为截图识别文本，不是结构化简历 JSON；页面折叠的“查看全部”等内容不会自动展开，不能据此声称已取到全文。开启 OCR 后仍输出截图路径；截图警告与失败原因保留。`preview` 成功输出不附加固定的每日额度提醒。OCR 失败仍报错，错误保留已保存 PNG 的绝对路径和 OCR 原因。
- `preview [姓名] --index <序号>` 使用最近一次列表的 1-based 序号，搜索池还须提供该行的 `--snapshot-ref <引用>`，姓名与序号同时提供时必须匹配同一人；姓名匹配多张卡片时拒绝。两种列表快照有效期均为 15 分钟，缺失、过期、页面刷新、卡片重建、列表换序或资料变化后必须重新执行对应列表命令，不自动重搜。推荐按全列表统一编号，分组不重置序号。`preview` 不支持 `--job`；旧深搜不支持序号预览。
- `chat` 输出仅覆盖当前已加载聊天消息；“附件简历消息：未发现”只表示这些消息里没有附件卡片，不表示在线简历不可读。纯简历卡片会话可正常读取，不要求先发送文字。
- `action request-attachment-resume` 和 `action agree-resume` 是向候选人索取附件/同意接收请求的独立操作，不是在线简历的前提。当前没有附件下载命令，也没有按 `resume_id` 或跨来源 ID 读取简历的接口。
- `send` 返回“文本已提交发送（未确认送达）”，仅证明已按发送键。`send --request-resume` 的后续操作失败时，错误保留文本已提交的事实和原因，须核对聊天记录，不能直接重跑整条命令。
- 查询与操作命令（`list`、`chat`、`action`、`send`、`positions`、`jd`、`recommend`、`search`、`preview`、`favorite`、`greet`）以及 `boss risk` 支持可选 `--json`；开启后 `stdout` 仅输出单个 `{ ok, command, data, error, exitCode }` JSON 信封，更新提示与诊断输出保留在 `stderr`。`send` / `greet` 的 JSON 回执同样不声称已确认送达或扣费。
- 进程退出码区分：`0` 成功、`1` 一般/用法错误（`CLI_ERROR`）、`2` 登录态失效（`AUTH_EXPIRED`）、`3` 风控熔断或本地风控停止（`RISK_CONTROL`）、`4` 付费/VIP 推广弹层阻断（`PAYWALL_BLOCKED`）。触发风控错误时会持久化 `~/.boss-cli/risk-stop.json`，后续页面命令直接以退出码 `3` 阻止，直到人工排查后执行 `boss risk --clear`；`login`、`shutdown`、`risk`、`help`、`version`、`update` 在风控停止期间仍可执行。

## 收藏命令的来源与确认

`boss favorite <姓名>` 或 `boss favorite [姓名] --index <序号>` 将唯一目标设为已收藏。`--remove` 将目标设为未收藏。状态已满足时不点击，重复执行不会反转状态。来源由当前主页面 URL 唯一判定，不提供 `--source`。

| 当前主页面 | 序号来源 | 列表与详情 |
| --- | --- | --- |
| `/web/chat/search` | 最近一次带关键词的 `boss search` | `searchFrame` 的 `.geek-info-card`。卡片 `props.geek.geekCard.encryptGeekId` 必须与主文档可见 `.resume-simple-box` 的 `props.geekInfo.encryptGeekId` 一致。真实状态为 `props.alreadyInterested` 数值 0 或 1。 |
| `/web/chat/recommend` | 最近一次 `boss recommend` | `recommendFrame` 的 `.candidate-card-wrap:not(.anonymous-geek-guide-card)`。卡片 `props.geekInfo.encryptGeekId` 必须与同 frame 可见详情的 `props.personInfo.encryptGeekId` 一致。真实状态为详情组件 `$data.enshrineGeek` 布尔值，且 `$data.isLikeLoading` 为 false。当前卡片没有 `data-geekid` 属性。 |
| `/web/chat/interaction` | 最近一次 `boss favorite --list` | `interactionFrame`，frame path 为 `/web/frame/recommend/interaction`。标签 `li.tab-item[title="收藏牛人"]` 选中类为 `curr`，状态为 9，卡片根为 `.candidate-card-wrap`。卡片 ID、详情位置及状态字段与推荐同型。外层 `.card-item` 不计数。 |

推荐与收藏从卡片根的 Vue 实例及其直接子组件中，按 `$options.name === "RecommendCandidateCard"` 且 `$el` 等于原卡片 DOM 唯一确定拥有者，再读取其 `props.geekInfo`。根 `__vue__` 在重绘后可能指向包装组件，不能直接把它当作身份来源。拥有者不唯一或不属于该卡片时拒绝操作；合法的数据与组件初始化在有界等待内完成，不以姓名或其他 ID 字段替代。

三种列表的编号不能混用。快照有效期 15 分钟，保存原卡片 DOM、平台 ID、完整可读资料与顺序。姓名必须唯一匹配，同时提供姓名和序号时必须指向同一人。缺失、过期、页面或 frame 换绑、列表重建、换序、ID 或资料变化均拒绝操作，不重搜、不按同名重找。

收藏命令开始先通过 `closeCResumePanel(page)` 关闭已有在线简历遮罩，确认关净后才打开新详情或进入只读收藏列表。设置事务无论成功或失败均关闭本次详情。关闭失败仍报错，保留已确认的收藏结果或原操作错误，不把操作重做一遍。

推荐与收藏共用的 frame 获取逻辑将 `contentFrame()` 尚无 URL 视为初始化未完成，在既有有界轮询内等待对应的已确认路径。非空无效 URL 报出来源、实际 URL 和目标路径，不导航回退或重试整条命令。

详情只读取唯一可见 `.resume-simple-box`。三个来源的收藏控件均为 `.like-icon-and-text > .like-icon`，旁边 `.btn-text` 为「收藏」或「已收藏」。真实状态、图标 `.like-icon-active` 和文本必须一致。操作前再次核对来源与详情 ID，需要变更时仅点击一次，等待并复核终态。身份失配、状态未知、加载未结束或结果未确认均报错。

`--list` 不能与姓名、`--index` 或 `--remove` 同用。列表就绪要求 `.list-wrap.card-list-wrap` 的 Vue `props.loading=false`、`error=false`，且 `.card-list` 的 `props.pageList` 数目与卡片一致，资料连续 500ms 稳定。`finished=false` 且有条目时仅输出当前已加载结果，明确仍有未加载内容。零条目必须同时满足 `finished=true` 与空 `pageList`，才报告空列表。沟通页的「收藏」标签和牛人管理页均不作为全局收藏入口。

从收藏列表取消后，确认允许本次取消引起的列表变化，仍核对原 URL、frame、快照身份和详情 ID。写入前保留完整快照校验。确认取消后作废收藏快照，后续编号须重新执行 `boss favorite --list`，避免误操作移位后的下一人。搜索和推荐不会放宽列表校验。

## 深度搜索暂不可用

`deep-search` 仍依赖已下线的 `/web/chat/aiform`，尚未迁移到 `/web/chat/search/ai`；新版暂须网页端人工使用。源码保留的旧页导航、表单操作及 `preview` / `greet` 分支不构成新版支持。

以下仅记录旧页面参数语义：岗位关键字可用位置参数或 `--job` 提供；`--core` / `--bonus` 可重复并同步对应分组，`--clear-core` / `--clear-bonus` 清空对应分组。旧实现默认只读表单与剩余匹配次数；仅显式传 `--match` 才点击“立即匹配”、消耗次数，并最多输出最新 20 条候选人。这些参数仍能解析，不表示当前功能可用。

## 搜索池 greet 的定位与确认

- `search` 完成筛选与实时读取后，将原卡片 DOM 对象、除活跃文案外的完整可读资料、顺序、快照编号和创建时间保存在搜索 iframe 中。开始新搜索会先作废旧快照，失败不会恢复旧快照。
- `greet` 要求当前位置是 `/web/chat/search`，不会为定位失败自动导航或重新搜索。每行输出独立快照引用。搜索池预览、试跑和正式沟通均须原样传递同一对 `--index N --snapshot-ref REF`。引用不含平台 ID，最多有效 15 分钟。允许无限滚动在列表末尾追加新卡片，也允许平台移除其他已沟通卡片（如 `chatCardSuccess_delete`），但仍校验存活快照卡片的相对顺序未变、未全量重建 DOM、当前列表中 `encryptGeekId` 无重复、目标卡片仍在 DOM 中且 ID 与资料（活跃文案除外）未变。缺失、刷新、卡片 DOM 全量重建、目标卡片已移出、列表换序、身份重复或资料变化都会拒绝操作，须先核对触达状态，不自动重试或按姓名补发。重新搜索后须重新审核，旧引用失效。
- 关键词与 `--index` 同时提供时，必须对应同一张卡片。正式操作在详情打开后保留原卡片对象，沟通入口点击前、切卡重试前、最终确认前均重新校验。不会按打码姓名重找。指定的岗位关键词须唯一匹配，选中岗位与目标不符时禁止确认。
- `--dry-run` 只在搜索池支持，检测到单在线职位、默认职位记忆或已在沟通等直发风险时拒绝点击，否则保留持久开聊模式，点击沟通入口后须唯一识别确认层和可用取消按钮，只点一次取消。最多等待 5 秒，连续两次观察到可见层消失才报告已取消。未知、多层歧义、按钮缺失或仍有残留均失败退出。搜索池预览截图后也须确认简历面板已关闭。推荐和深搜页会先拒绝，零按钮点击。搜索池入口若未出现弹层，须人工核对平台状态。
- 正式执行优先账号权益（兼容「使用VVIP/VIP/账号沟通权益联系牛人」标题）；只有当前弹层明确不足且确认不可用时，才切换并验证畅聊卡模式。若首次弹层为已知但非账号权益的确认层（如畅聊卡），先取消关闭再报错，避免遗留阻塞弹层；未知弹层不点击内部按钮。先排除残留详情，等待唯一目标详情与开聊模式就绪，歧义或超时停止。检查或切换开聊模式后（含异常路径），会先关闭可见 `.dialog-lib-resume` 详情抽屉再点击卡片沟通按钮，避免抽屉堆叠；确认前若勾选了 `.job-default-checked-wrap .cur-radio.selected`（「本次搜索下，再次沟通时将默认以该职位开聊」），自动取消勾选并验证未选中后才点击确认，取消勾选失败则中止且零确认。取消弹层前先滚动取消按钮入视口。提交确认和实际发送、扣费是不同结果，不能仅凭退出码零登记为已发送。
- 当前 UI 已验证 `.geek-info-card.__vue__.$props.geek.geekCard.encryptGeekId` 与结果响应的候选人标识对应。快照加入该标识，缺失或变更立即停止；不承诺永久或跨平台稳定。旧版本 search 没有快照，升级后须重新搜索。

## 搜索加载与窗口状态

- 初始化、切换岗位后以及最终读取前，只从当前主页面的 `iframe[name="searchFrame"]` 获取绑定 frame。允许只读搜索在初始化/切岗后重新取得该 iframe；greet 不会借此重新定位人选。
- 主页面必须仍为 `/web/chat/search`。等待网络空闲、可见 loading 消失、岗位标签与 active 项一致、指定关键词/城市匹配，以及完整语义资料连续 500ms 稳定。初始化和选岗使用 form-ready，合法初始使用说明页只须输入框、列表容器、岗位控件就绪，不要求已产生结果。匹配业务响应后使用 results-ready，空查询结果必须存在可见 `.empty-tips`，无卡片本身不是查询成功证据。
- 关键词变化时，只有输入框回填不能说明结果更新；必须收到同一动作 frame 新发起的 `/wapi/zpitem/web/boss/search/geeks.json` 响应，keywords 精确匹配、page=1；不限岗位 jobId 必须为空，明确岗位 jobId 必须等于同次选岗 `getFilterConditions.encryptJobId` 的绑定值；传 `--exclude-viewed` 时须含 `viewResume=1`，传 `--exclude-colleague-exchange` 时须含 `exchangeResume=1`。HTTP2xx、code=0 且 zpData.geeks 数组有效后，响应/当前 DOM 的 encryptGeekId 必须按顺序完全一致。无关埋点、autoSuggest 和仅资料变化均不作为成功依据。
- 清空筛选后重新读取学历、经验、年龄、院校、其他筛选及两个排除复选框，仍有残留则停止。最终创建快照前再校验主 URL、当前 iframe 绑定及岗位/关键词/指定城市。
- 城市仅在有关键词时应用：`--city` 优先，否则读取 `BOSS_SEARCH_CITY`；仍为空则不操作城市控件，并非强制“不限城市”。城市不在清空筛选范围内，可能沿用页面已有值，也可能被平台在换岗时清除；需要固定城市应每次显式指定或配置该环境变量，再核对结果标题的页面实际条件。
- 主壳、侧栏导航、搜索及推荐列表/岗位下拉/岗位搜索/选中状态，以及聊天列表/筛选/会话详情/消息就绪的非动画 DOM 条件使用 100ms 数值 polling，不依赖隐藏页面可能停止的 requestAnimationFrame。不会为这些等待恢复最小化窗口或提高 protocolTimeout。在线简历截图仍沿用可见窗口绘制 canvas 的既有流程。
- work/education 按 `.date` 和 `.t-tooltip-slot` 完整语义文本读取，排除 `.t-tooltip-content` 中的重复浮层副本；实际日期、公司、岗位、院校或专业变化仍会触发身份失配。
- 搜索标签从 `.info-tags-measure .info-tags-item` 的完整语义集合读取。可见 `.info-tags` 会因窗口隐藏或宽度截断为零至若干项，不能作为资料快照来源；显示布局变化不使快照失效，真实标签变化仍拒绝。

- 每次有关键词的 search 先确保不限职位，再按 --job 选择唯一目标，连续相同岗位也建立新的选岗请求绑定，不跨 CLI 进程沿用 jobId 缓存。

- 公开 `boss search` 不提供关键词时只进入表单并清除旧搜索快照，不应用岗位/筛选参数、不输出候选结果；暖页面已有关键词或结果也不会复用。所有候选结果输出必须来自本轮显式关键词的匹配业务响应，并通过 results-ready 和平台ID顺序校验后创建快照。
- 搜索 iframe URL 参数全空、零卡片和「按回车键搜索」可以是合法初始表单，不作为页面故障判据。
- 仅 `search` / `recommend` 的只读初始化入口对 Puppeteer `TimeoutError` 增补阶段、当前页面、原始 message 与 cause，并提示确认登录/验证后显式 `boss reload`，再重新执行原只读命令；非超时错误原样传播，不自动刷新或重试。`preview` / `greet` 的就绪判断不附该恢复提示。`reload` 成功仅表示主壳与侧栏就绪，旧搜索快照已失效，不能据此认定搜索结果已恢复。
- `boss shutdown` 实际关闭端口上的浏览器并保留 profile；`boss reload` 使用现有会话生命周期，只刷新当前主壳页，不通过关闭或另建浏览器恢复。
