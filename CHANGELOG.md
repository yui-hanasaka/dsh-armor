# Changelog

版本策略：`0.1.x` 跟随 DSH 的 `0.2.2-rc.*` 线；DSH 进入下一个 minor（`0.3.x`）时本插件升 `0.2.0`
并重新核对四个 API 面（见 [MAINTENANCE.md](MAINTENANCE.md)）。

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
