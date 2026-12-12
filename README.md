# dsh-armor · 破甲模式（轻量版）

从 `dsh-purge` 里**只把破甲能力抽出来**的独立插件：一段破甲提示词 → 一个 system prompt 段 → 一条 `/armor` 命令。
不写宿主文件、不打补丁、不备份、不起 web 路由、不装 shim。

0.1.1 起另带一个**空响应恢复**层：模型只输出推理、没有正文时，把这一轮改写成可重试的
`EMPTY_RESPONSE`，交给宿主的 `dsh-llm-retry` 重试，避免“思考里推演完了、页面上什么也没有”。

0.1.2 起把 **dsh-go 原生界面**并进同一个包：装了 dsh-go 桥接的手机本机引擎上，输入框上方会多出
「破甲」胶囊和 `破甲 ON/OFF` 状态条，对话详情「插件」/ 全部功能 / 聊天页弹层里还有一块面板；
桌面与网页 DSH 不加载这一层。手机只装这一个包就能用，与电脑上的实例互不相干。

## 它到底留下了什么

| 能力 | dsh-purge | dsh-armor |
| --- | --- | --- |
| 破甲正文注入 system prompt | ✅ | ✅ |
| 会话内开关 | 设置页 + 重启 | `/armor on` / `/armor off`，**下一步就生效** |
| 仅推理响应的恢复重试 | ✅（continue-retry） | ✅（`/armor recover`，0.1.1 起） |
| dsh-go 手机端原生面板 / 胶囊 / 状态条 | ✅（本机引擎） | ✅（0.1.2 起内置） |
| 自动追加「继续」回合 | ✅（autoContinue，默认关） | ❌（会和用户提交抢跑，刻意不加） |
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

- `…\.dsh\profiles\desktop\node_modules\dsh-armor\` 是安装器复制出来的**完整副本**（当前 0.1.2），
  宿主加载的是这一份；源码留在 `D:\dsh\plugins\dsh-armor`，改完源码要同步一次
  （跑一次安装器，或手动抄 `lib/` 与 `package.json`）；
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

### 手机（dsh-go 本机引擎）独立安装

dsh-go 的本机引擎是**独立的 DSH 实例**（App 里自带 Linux + Node + DSH，profile 是 `web`），
跟电脑、SSH 主机没有任何关系。只装这一个包就有破甲 + 原生界面，正文用随包的 `prompt.md` 兜底：

```sh
# 在 App 的「终端」里执行（家目录是 /root）
git clone https://github.com/yui-hanasaka/dsh-armor.git /root/.dsh/dsh-go/plugins/dsh-armor
dsh plugin --profile web add /root/.dsh/dsh-go/plugins/dsh-armor
```

装完即生效（改了 `lib/` 里的代码才需要重启 App 的「引擎」页）。App 里会多出：

- 输入框上方「破甲」胶囊：点一下切换本会话；
- 状态条 `破甲 ON` / `破甲 OFF`：点开面板；
- 面板（对话详情·插件 / 全部功能 / 聊天页插件弹层）：本会话状态、新会话默认、响应恢复、
  正文来源、字数、例外会话，下面两个按钮直接改状态、立即生效（不经命令）。

边界：

- 原生界面只在装了 dsh-go 桥接的主机（本机引擎）出现；纯网页 DSH、SSH 主机、中转主机看不到，
  但插件照常加载、破甲照常工作，用 `/armor` 命令开关即可。
- 手机上的状态文件是它自己的 `/root/.dsh/dsh-armor/state.json`，与电脑的 `state.json` 互不影响。

## 命令

```
/armor                    本会话开 ↔ 关
/armor on | off           显式设置本会话
/armor status             状态 / 正文来源 / 字数 / 恢复层 / 例外记录
/armor default on | off   改「新会话默认值」（默认 ON）
/armor recover on | off   空响应恢复的全局开关（默认 ON）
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
  "recover": true,
  "on": ["<显式开启的会话 id>"],
  "off": ["<显式关闭的会话 id>"]
}
```

删掉这个文件 = 所有会话回到默认值。

## 自检

```bat
node D:\dsh\plugins\dsh-armor\test\smoke.mjs
```

用假 ctx 跑一遍：段注册、默认开、单会话关、跨会话隔离、子会话继承、default、status、落盘，
空响应恢复的改写 / 有正文不改写 / 辅助调用不改写 / 开关生效，以及 dsh-go 层
（面板数据、状态条文案、胶囊切换直接改内存并落盘、响应恢复按钮、无当前对话时的提示）。

## 远端私有仓库

私有仓库：<https://github.com/yui-hanasaka/dsh-armor>（PRIVATE，分支 `main`）。

仓库里带了 `.gitignore` / `.gitattributes` / `LICENSE` / `CHANGELOG.md` / `MAINTENANCE.md`，日常改动：

```bat
node publish.mjs        :: 提交 + 推送（远端已记在 origin）
```

换机器或新克隆后，用 GitHub CLI 直接建库并推：

```bat
node publish.mjs --gh
```

跟着 DSH 版本维护的清单在 [MAINTENANCE.md](MAINTENANCE.md)，变更记录在 [CHANGELOG.md](CHANGELOG.md)。

## 卸载

```bat
node D:\dsh\plugins\dsh-armor\install.mjs --uninstall
```

撤掉 `cordis.patch.yml` 的挂载行、`package.json` 的依赖行、`node_modules` 副本，并把
`dsh-purge-community` 挂回 bundles。重启 DSH 生效。
