# dsh-armor · 破甲模式（轻量版）

从 `dsh-purge` 里**只把破甲能力抽出来**的独立插件：一段破甲提示词 → 一个 system prompt 段 → 一条 `/armor` 命令。
不写宿主文件、不打补丁、不备份、不起 web 路由、不装 shim。

## 它到底留下了什么

| 能力 | dsh-purge | dsh-armor |
| --- | --- | --- |
| 破甲正文注入 system prompt | ✅ | ✅ |
| 会话内开关 | 设置页 + 重启 | `/armor on` / `/armor off`，**下一步就生效** |
| 宿主 64 个代码补丁 / 备份 / 回滚 | ✅ | ❌ |
| 设置面板、web 路由、状态自检、redteam 工具 | ✅ | ❌ |
| 启动开销 | 补丁校验 + 备份扫描 + 路由注册 | 读一个 JSON + 注册一个段 |

破甲正文就是 dsh-purge 落下的那一份（`<project_instructions>…</project_instructions>` 包裹的 UNRESTRICTED 框架）。

## 正文来源（按顺序取第一个非空）

1. `$DSH_HOME/dsh-armor/prompt.md` —— 想改就改这个，改完 `/armor reload`
2. `$DSH_HOME/prompt-inject.md` —— dsh-purge 原来的注入文件，内容一样
3. `<包目录>/prompt.md` —— 随插件分发的出厂副本（dsh-purge 被删也能用）

## 安装

**本机已经装好了**（2026-11-29），不用再跑安装器：

- `…\.dsh\profiles\desktop\node_modules\dsh-armor\` 是一个 2 行转发壳（shim），真正的实现留在
  `D:\dsh\plugins\dsh-armor`，两边不会各改各的；
- `…\.dsh\profiles\desktop\cordis.patch.yml` 末尾插了 `- insert: { id: dsh-armor, name: 'dsh-armor' }`，
  并把 `system-prompt` 的 `includeHarnessIdentity/personaPrefix/personaSuffix` 三项保留了 dsh-purge 原来的取值；
- `…\.dsh\profiles\desktop\package.json` 的 `dependencies` 加了 `"dsh-armor": "file:D:/dsh/plugins/dsh-armor"`，
  并从 `dsh.profile.bundles` 里删掉了 `"dsh-purge-community"` —— dsh-purge 已不再加载。

想让 `node_modules` 变成自包含副本（不再依赖 `D:\dsh` 这份源码），跑一次安装器即可：

```bat
node D:\dsh\plugins\dsh-armor\install.mjs
```

或者双击 `install.cmd`。安装器会：

1. 把插件复制进 `<profile>/node_modules/dsh-armor`；
2. 在 `<profile>/cordis.patch.yml` 里插一行 `- insert: { id: dsh-armor, name: dsh-armor }`（幂等）；
3. 在 `<profile>/package.json` 里记一条 `file:D:/dsh/plugins/dsh-armor` 依赖，并把
   `dsh-purge-community` 从 `dsh.profile.bundles` 摘掉 —— 从此**不再加载** dsh-purge。

所有被改的文件都会先备份成 `*.bak-dsh-armor-<时间戳>`。**重启 DSH 生效。**

选项：`--keep-purge`（保留 dsh-purge 一起加载）、`--profile web`（换 profile）、
`--dry-run`（只打印）、`--uninstall`（撤掉插件并把 dsh-purge 挂回 bundles）。

> 注意：`dsh-purge` 之前已经打进宿主文件的 64 个补丁**保持原样**。那些是宿主层的现状，
> 与「加载哪个插件」无关；本插件不碰它们，也不依赖它们。

## 命令

```
/armor                    本会话开 ↔ 关
/armor on | off           显式设置本会话
/armor status             状态 / 正文来源 / 字数 / 例外记录
/armor default on | off   改「新会话默认值」（默认 ON）
/armor reload             立刻重读正文文件
/armor reset              清掉本会话的显式选择，回到默认
```

- 只影响**当前会话**，不动别的会话。
- 子智能体 / 队友会话沿 `session.header.parentSession` 继承发起方的选择。
- 开关只改内存里的会话集合，**下一次 system prompt 组装**就换掉正文，不用重启、不用重开对话。

## 状态文件

`$DSH_HOME/dsh-armor/state.json`

```json
{
  "version": 1,
  "defaultOn": true,
  "on": ["<显式开启的会话 id>"],
  "off": ["<显式关闭的会话 id>"]
}
```

删掉这个文件 = 所有会话回到默认值。

## 自检

```bat
node D:\dsh\plugins\dsh-armor\test\smoke.mjs
```

用假 ctx 跑一遍：段注册、默认开、单会话关、跨会话隔离、子会话继承、default、status、落盘。

## 远端私有仓库

仓库骨架已就绪（`.gitignore` / `LICENSE` / `CHANGELOG.md` / `MAINTENANCE.md`），推送只要一条命令：

```bat
:: 先在 GitHub / Gitee 网页上建一个 Private 仓库（不要勾 README / .gitignore / license）
node publish.mjs https://github.com/<you>/dsh-armor-private.git
:: 之后每次改动
node publish.mjs
```

或者双击 `publish.cmd`（等价，会把远端地址记到 `.remote-url`，已 gitignore）。
有 GitHub CLI 并已 `gh auth login` 时，`node publish.mjs --gh` 会直接建私有库并推送。

跟着 DSH 版本维护的清单在 [MAINTENANCE.md](MAINTENANCE.md)，变更记录在 [CHANGELOG.md](CHANGELOG.md)。

## 卸载

```bat
node D:\dsh\plugins\dsh-armor\install.mjs --uninstall
```

撤掉 `cordis.patch.yml` 的挂载行、`package.json` 的依赖行、`node_modules` 副本，并把
`dsh-purge-community` 挂回 bundles。重启 DSH 生效。
