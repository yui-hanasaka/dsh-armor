# 跟着 DSH 版本维护 dsh-armor

这个插件只碰 DSH 的四个稳定面，升级时逐个核对即可，不需要读整个宿主。

## 1. 每升一个 DSH 版本要做的四件事

```bat
:: ① 记下新宿主版本
"D:\deepseekharness\DeepSeek Harness.exe" --version        :: 或看 resources\app\dsh\node_modules\@deepseek-ai\dsh\package.json 的 version

:: ② 跑自检（段注册 / 开关 / 继承 / 落盘）
node D:\dsh\plugins\dsh-armor\test\smoke.mjs

:: ③ 起一个会话，敲 /armor status —— 应报「破甲 ON」、正文非 0 字
:: ④ 敲 /armor off，再看下一轮 system prompt 里那段正文是否真的消失；然后 /armor on 加回来
```

②③④ 全过 → 打开 `package.json`，把 `"dsh": { "verifiedAgainst": "<新版本>" }` 改掉，提交，打 tag。

## 2. 四个 API 面（升级时重点看）

| 用到的东西 | 位置 | 失效表现 | 兜底 |
|---|---|---|---|
| `ctx.systemPrompt.section({name,order,text,interpolate})` | `lib/index.js` `armorSection()` | 正文完全没进 system prompt | `apply()` 里 try/catch，命令仍可用 |
| `context.agent.session` / `session.header.parentSession` | `armorEnabled()` | 开关不生效 / 子会话不继承 | 无 |
| `ctx.inject(['commands'], …)` + `commands.register({name,description,input,handler})` | `installCommand()` | `/armor` 不出现在命令列表 | 退到 `/armor-mode` |
| `CommandInvocation.agent / rawInput` → `{kind:'text'…}` 返回值 | `createHandler()` | 命令报错或返回空白 | 无 |

快速对文档：

```
D:\deepseekharness\resources\app\dsh\node_modules\@deepseek-ai\dsh\docs\subsystems\system-prompt.md
D:\deepseekharness\resources\app\dsh\node_modules\@deepseek-ai\dsh\docs\subsystems\commands.md
```

## 3. 发布与安装

```bat
:: 首次推到私有库
node publish.mjs https://github.com/<you>/dsh-armor-private.git

:: 之后每次改动
node publish.mjs

:: 用 GitHub CLI 建私有库并推送（需要 gh auth login）
node publish.mjs --gh
```

安装到本机 profile（幂等，会写 `*.bak-dsh-armor-<时间戳>` 备份）：

```bat
node install.mjs                :: 默认 profile: desktop
node install.mjs --keep-purge   :: 保留 dsh-purge 一起加载
node install.mjs --uninstall    :: 撤掉插件并把 dsh-purge 挂回 bundles
```

## 4. 已知边界

- **不碰宿主的 64 个 dsh-purge 补丁**。那些补丁改的是 `resources\app` 里的宿主文件；本插件只做
  system prompt 段注入，dsh-purge 卸不卸载都不影响它。反过来说，宿主被 DSH 升级覆盖后，
  那些补丁会消失，破甲正文仍然由本插件提供（这是设计上的解耦）。
- **段文本每步重算**，改动正文不需要重启；改 `lib/index.js` 才需要重启（模块已加载）。
- **子会话继承**只沿 `header.parentSession` 走一层链路，深度上限 8；没有父会话记录的孤儿会话
  按 `defaultOn` 处理。
- **`/armor off` 后同一轮已发出的请求不变**：下一次 system prompt 组装才生效。
