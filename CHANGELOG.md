# Changelog

版本策略：`0.1.x` 跟随 DSH 的 `0.2.2-rc.*` 线；DSH 进入下一个 minor（`0.3.x`）时本插件升 `0.2.0`
并重新核对四个 API 面（见 [MAINTENANCE.md](MAINTENANCE.md)）。

## 0.1.2 — 2026-12-12

把 `dsh-go` 原生界面并进同一个包，手机（本机引擎）只装这一个包就够。

- `package.json` 增加 `dshGo` 清单：胶囊 `toggle`、状态条 `status`、面板 `armor`
  （placement 覆盖 `session.tab` / `features` / `chat.panel`，弹层打开），并声明 `engines.dsh`。
- 新增 `lib/go.js`：`ctx.inject(['dshGo'], …)` 注册三处插槽；数据直接读内存里的 `ArmorState`
  与正文缓存，**切换不经 `/armor` 命令**，改完立刻 push 并落盘，面板零延迟。
- 没有 dsh-go 桥接的主机（桌面 / 网页 / SSH / 中转）不会进入注入回调，行为与 0.1.1 一致。
- `test/smoke.mjs` 从 11 条扩到 12 条：新增面板数据、状态条、胶囊切换落盘、响应恢复按钮、
  英文文案四组断言。
- 同步更新 README（新增「手机（dsh-go 本机引擎）独立安装」小节）。

## 0.1.1 — 2026-12-12

从 `dsh-purge-community` 1.7.26 里吸收唯一一项对破甲有实际提升的改动：仅推理响应的恢复。

- 新增 `lib/recover.js`：监听 `llm/stream`，整条流没有正文块 / `tool-call` / 图片 / 文件，
  而 `finish.reason.kind === 'stop'` 时，把该块改写成 `error` + `failure.code = 'EMPTY_RESPONSE'`。
  宿主的 `dsh-llm` 把 `EMPTY_RESPONSE` 放在 `DEFAULT_RETRYABLE_CODES`（默认重试 5 次），
  由 `dsh-llm-retry` 在 failed-step 扩展点自动重试，等于把"思考里已经写完的答案"再捡回来一次。
- 边界：只处理带 `sessionId` 的 agent 请求；`signal.aborted`（用户中断）不改写；已产出的回合零改动。
- 新增 `/armor recover on|off`，`state.json` 多一个 `recover` 字段（默认 `true`），
  `/armor status` 多一行 `恢复: ON/OFF`（未挂载时会写明原因）。
- 刻意**不搬** `dsh-purge` 的 `autoContinue` 续跑回合：它默认关，且 idle 后自动追加"继续"
  会与用户手动提交抢跑。
- `test/smoke.mjs` 从 10 条扩到 11 条：新增强制改写、有正文不改写、辅助调用不改写、开关生效四条断言。

## 0.1.0 — 2026-11-30

首个版本，从 `dsh-purge-community` 的注入层里把破甲能力剥离出来。

- 提取 `$DSH_HOME/prompt-inject.md` 的正文（规范化后）为随包 `prompt.md`，作为最后一个兜底来源。
- 正文来源优先级：`$DSH_HOME/dsh-armor/prompt.md` → `$DSH_HOME/prompt-inject.md` → 包内 `prompt.md`。
- 注入方式：`ctx.systemPrompt.section()`，`order = -100000`（与 dsh-purge 同位次），`interpolate: false`。
- 新增 `/armor` 命令：`on | off | status | default on|off | reload | reset`，缺省为切换本会话。
- 会话级持久化 `$DSH_HOME/dsh-armor/state.json`（`defaultOn` + `on[]` / `off[]`）。
- 子会话沿 `session.header.parentSession` 继承发起方的显式选择。
- 零依赖、零宿主补丁、零 web 路由：`lib/index.js` 单文件 326 行。
- `install.mjs` / `install.cmd`：复制进 profile、插挂载行、记依赖、把 `dsh-purge-community`
  从 `dsh.profile.bundles` 摘掉；`--uninstall` 原样撤回。
- `test/smoke.mjs`：10 条假 ctx 断言（段注册 / 默认开 / 单会话关 / 跨会话隔离 / 继承 / default / status / 落盘）。
