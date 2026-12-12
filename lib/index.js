/**
 * dsh-armor — 破甲模式（最小实现）
 *
 * 只做一件事：把一段 operator 提示词当作 system prompt 段注入，并允许用 `/armor`
 * 命令按会话随时开启或关闭。
 *
 * 和 dsh-purge 的区别（也就是「小巧」的全部含义）：
 *   - 不写宿主文件、不打 64 个补丁、不备份、不起 web 路由、不写 shim；
 *   - 加载成本 = 一次 state.json 读取 + 一次 section 注册；
 *   - 开/关只改内存里的会话集合，下一次 system prompt 组装立刻生效，不用重启。
 *
 * 另带一个可选层：空响应恢复（lib/recover.js）。它只把「只有推理、没有正文」的
 * stop 改写成可重试的 EMPTY_RESPONSE，交给宿主的 dsh-llm-retry 重试；默认开，
 * `/armor recover off` 可关。它不改任何正文，也不参与内容判定。
 *
 * 注入文本按以下顺序取第一个非空项：
 *   1. $DSH_HOME/dsh-armor/prompt.md     （本插件自己的可编辑文件）
 *   2. $DSH_HOME/prompt-inject.md        （dsh-purge 落下的同一份破甲正文）
 *   3. <包目录>/prompt.md                （随插件分发的出厂副本）
 */

import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { installGo } from './go.js'
import { installRecover } from './recover.js'

export const name = 'dsh-armor'
export const inject = ['systemPrompt']

const PACKAGE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

/** 段名：唯一即可，别的插件按名字找段时不会撞上 dsh-purge。 */
const SECTION_NAME = 'dsh-armor'
/** 与 dsh-purge 同一位次：排在官方 persona / 工具说明之前，当整段开场白用。 */
const SECTION_ORDER = -100000
/** 子会话向上找父会话的层数上限（队友 → 子智能体 → 孙……）。 */
const MAX_INHERIT_DEPTH = 8
const PROMPT_CACHE_MS = 1000

function homeDir() {
  const fromEnv = process.env.DSH_HOME
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
  return join(homedir(), '.dsh')
}

const stateFile = () => join(homeDir(), 'dsh-armor', 'state.json')
const promptOverrideFile = () => join(homeDir(), 'dsh-armor', 'prompt.md')

/** 会话 id：宿主在 session.id 上，老格式在 header.id 上，两处都认。 */
function sessionIdOf(session) {
  const id = session?.id ?? session?.header?.id
  return id === undefined || id === null ? '' : String(id)
}

function stringList(value) {
  const out = []
  if (!Array.isArray(value)) return out
  for (const item of value) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (trimmed !== '' && !out.includes(trimmed)) out.push(trimmed)
  }
  return out
}

/** 会话级开关的持久化状态：默认开，`on`/`off` 是逐会话例外；`recover` 是空响应恢复的全局开关。 */
class ArmorState {
  constructor() {
    this.state = { version: 1, defaultOn: true, recover: true, on: [], off: [] }
  }

  get file() {
    return stateFile()
  }

  load() {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8'))
      this.state = {
        version: 1,
        defaultOn: raw?.defaultOn !== false,
        recover: raw?.recover !== false,
        on: stringList(raw?.on),
        off: stringList(raw?.off),
      }
    } catch {
      // 首次运行或文件损坏：用默认值，不阻塞插件加载。
    }
    return this
  }

  save() {
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      const tmp = `${this.file}.tmp`
      writeFileSync(tmp, `${JSON.stringify(this.state, null, 2)}\n`, 'utf8')
      renameSync(tmp, this.file)
    } catch (error) {
      console.warn('[dsh-armor] 状态写入失败:', error?.message ?? error)
    }
  }

  /** 显式选择：true=开，false=关，null=没为这个会话做过选择。 */
  choiceFor(id) {
    if (!id) return null
    if (this.state.off.includes(id)) return false
    if (this.state.on.includes(id)) return true
    return null
  }

  setFor(id, enabled) {
    this.state.on = this.state.on.filter((item) => item !== id)
    this.state.off = this.state.off.filter((item) => item !== id)
    if (enabled) this.state.on.push(id)
    else this.state.off.push(id)
    this.save()
  }

  clearFor(id) {
    const before = this.state.on.length + this.state.off.length
    this.state.on = this.state.on.filter((item) => item !== id)
    this.state.off = this.state.off.filter((item) => item !== id)
    if (this.state.on.length + this.state.off.length !== before) this.save()
  }
}

/** 空响应恢复的真实状态：开关在 state.json 里，mounted 表示宿主事件是否真的挂上了。 */
const recoverState = { mounted: false, error: '' }

function describeRecover(state) {
  if (state.state.recover === false) return 'OFF（/armor recover off）'
  if (recoverState.mounted) return 'ON'
  return `OFF（未挂载：${recoverState.error || '宿主没有 llm/stream 事件'}）`
}

const promptCache = { at: 0, text: '' }

function readText(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

/** 破甲正文：override → prompt-inject.md → 包内副本。结果按秒缓存，避免每步都读盘。 */
function currentPromptText() {
  const now = Date.now()
  if (now - promptCache.at < PROMPT_CACHE_MS) return promptCache.text
  let text = ''
  for (const candidate of [promptOverrideFile(), join(homeDir(), 'prompt-inject.md'), join(PACKAGE_ROOT, 'prompt.md')]) {
    const body = readText(candidate).trim()
    if (body !== '') {
      text = body
      break
    }
  }
  promptCache.at = now
  promptCache.text = text
  return text
}

function promptSourceLabel() {
  for (const [label, path] of [
    ['$DSH_HOME/dsh-armor/prompt.md', promptOverrideFile()],
    ['$DSH_HOME/prompt-inject.md', join(homeDir(), 'prompt-inject.md')],
    ['包内 prompt.md', join(PACKAGE_ROOT, 'prompt.md')],
  ]) {
    try {
      if (statSync(path).size > 0) return { label, path }
    } catch {
      // 不存在就试下一个
    }
  }
  return { label: '未找到', path: '' }
}

/**
 * 判定一个会话是否处于破甲模式。
 *
 * 顺序：本会话显式选择 → 沿 header.parentSession 找父会话的显式选择 → 全局默认。
 * 子智能体因此继承发起方的选择，不需要额外配置。
 */
function armorEnabled(state, session) {
  let node = session
  for (let depth = 0; node && depth < MAX_INHERIT_DEPTH; depth += 1) {
    const choice = state.choiceFor(sessionIdOf(node))
    if (choice !== null) return choice
    const parent = node?.header?.parentSession
    if (!parent) break
    const parentId = typeof parent === 'string' ? parent : parent?.id
    if (!parentId) break
    node = { id: parentId, header: {} }
  }
  return state.state.defaultOn !== false
}

const HELP_TEXT = [
  '/armor            本会话开↔关',
  '/armor on|off     本会话显式设置',
  '/armor status     看当前状态、正文来源与字数',
  '/armor default on|off  改「新会话默认值」',
  '/armor reload     立刻重读破甲正文',
  '/armor reset      清掉本会话的显式选择（回到默认/继承）',
  '/armor recover on|off  空响应恢复（只有推理没正文时交给宿主重试）',
].join('\n')

function failure(text) {
  return { kind: 'error', text }
}

function success(text) {
  return { kind: 'success', text }
}

function describeSession(state, session) {
  const id = sessionIdOf(session)
  const choice = state.choiceFor(id)
  const enabled = armorEnabled(state, session)
  const source = promptSourceLabel()
  const bytes = currentPromptText().length
  return [
    `会话: ${id || '(未知)'}`,
    `状态: ${enabled ? '破甲 ON' : '破甲 OFF'}${choice === null ? '（跟随默认/继承）' : '（本会话显式设置）'}`,
    `新会话默认: ${state.state.defaultOn !== false ? 'ON' : 'OFF'}`,
    `正文: ${source.label}${source.path ? ` · ${source.path}` : ''}`,
    `字数: ${bytes}`,
    `恢复: ${describeRecover(state)}`,
    `例外记录: on=${state.state.on.length} off=${state.state.off.length}`,
  ].join('\n')
}

function createHandler(state) {
  return (invocation) => {
    const raw = String(invocation?.rawInput ?? '').trim()
    const [verbRaw = '', argRaw = ''] = raw.split(/\s+/)
    const verb = verbRaw.toLowerCase()
    const arg = argRaw.toLowerCase()
    const session = invocation?.agent?.session
    const id = sessionIdOf(session)

    try {
      if (verb === '' || verb === 'toggle') {
        if (!id) return failure('当前会话还没有 id，无法单独开关')
        const next = !armorEnabled(state, session)
        state.setFor(id, next)
        return success(`破甲已${next ? '开启' : '关闭'}（本会话）。下一次请求生效。`)
      }

      if (verb === 'on' || verb === 'off') {
        if (!id) return failure('当前会话还没有 id，无法单独开关')
        const enabled = verb === 'on'
        state.setFor(id, enabled)
        return success(`破甲已${enabled ? '开启' : '关闭'}（本会话）。下一次请求生效。`)
      }

      if (verb === 'status') return success(describeSession(state, session))

      if (verb === 'default') {
        if (arg !== 'on' && arg !== 'off') return failure('用法: /armor default on|off')
        state.state.defaultOn = arg === 'on'
        state.save()
        return success(`新会话默认破甲: ${arg === 'on' ? 'ON' : 'OFF'}（已保存）`)
      }

      if (verb === 'recover') {
        if (arg !== 'on' && arg !== 'off') {
          return success(`空响应恢复: ${describeRecover(state)}\n\n用法: /armor recover on|off`)
        }
        state.state.recover = arg === 'on'
        state.save()
        return success(`空响应恢复已${arg === 'on' ? '开启' : '关闭'}（全局，已保存）。下一次请求生效。`)
      }

      if (verb === 'reload') {
        promptCache.at = 0
        const source = promptSourceLabel()
        return success(`已重读破甲正文: ${source.label} · ${currentPromptText().length} 字`)
      }

      if (verb === 'reset') {
        if (!id) return failure('当前会话还没有 id')
        state.clearFor(id)
        return success(`已清除本会话的显式选择，回到默认: ${armorEnabled(state, session) ? 'ON' : 'OFF'}`)
      }

      if (verb === 'help') return success(HELP_TEXT)
      return failure(`未知子命令: ${verbRaw}\n\n${HELP_TEXT}`)
    } catch (error) {
      return failure(`[dsh-armor] ${error?.message ?? error}`)
    }
  }
}

function armorSection(state) {
  return {
    name: SECTION_NAME,
    order: SECTION_ORDER,
    // 正文里可能有 {{...}}；关掉插值，避免宿主把它当变量名解析后整段丢掉。
    interpolate: false,
    text: (context) => {
      if (!armorEnabled(state, context?.agent?.session)) return ''
      return currentPromptText()
    },
  }
}

/** 注册命令；名字被别的插件占用时退到 armor-mode，绝不让 apply 炸掉。 */
function installCommand(ctx, state) {
  const command = {
    name: 'armor',
    description: '破甲模式：本会话开↔关无限制提示词注入（on | off | status | default | reload | reset）',
    input: { hint: 'on | off | status | default on|off | reload | reset' },
    handler: createHandler(state),
  }
  const tryRegister = (host, name) => {
    const commands = typeof host?.get === 'function' ? host.get('commands') : host?.commands
    if (!commands || typeof commands.register !== 'function') return false
    try {
      commands.register({ ...command, name })
      return true
    } catch (error) {
      const message = String(error?.message ?? error)
      if (message.includes('already registered')) return false
      throw error
    }
  }
  const attach = (host) => {
    try {
      if (tryRegister(host, 'armor')) return
      if (!tryRegister(host, 'armor-mode')) console.warn('[dsh-armor] /armor 与 /armor-mode 都被占用，命令未注册')
    } catch (error) {
      console.warn('[dsh-armor] 命令注册失败:', error?.message ?? error)
    }
  }
  if (typeof ctx.inject === 'function') ctx.inject(['commands'], attach)
  else attach(ctx)
}

export function apply(ctx) {
  const state = new ArmorState().load()

  // 段注册失败（同名已注册）只影响注入，不该拖垮命令注册。
  try {
    ctx.systemPrompt.section(armorSection(state))
  } catch (error) {
    console.warn('[dsh-armor] system prompt 段注册失败:', error?.message ?? error)
  }

  // 空响应恢复：宿主没有 llm/stream 时只影响状态显示，不让 apply 失败。
  const mounted = installRecover(ctx, { enabled: () => state.state.recover !== false })
  recoverState.mounted = typeof mounted === 'function'
  if (!recoverState.mounted) {
    recoverState.error = '宿主没有可注册的 llm/stream 事件'
    console.warn('[dsh-armor] 空响应恢复未挂载:', recoverState.error)
  }

  // dsh-go 原生界面：只有装了桥接的主机才会进到回调里，桌面/网页什么都不多加载。
  installGo(ctx, {
    state,
    choiceFor: (id) => state.choiceFor(id),
    parentOf: (id) => {
      try {
        const parent = ctx.get('sessions')?.get?.(id)?.header?.parentSession
        if (typeof parent === 'string') return parent
        return parent?.id
      } catch {
        return undefined
      }
    },
    promptInfo: () => {
      const source = promptSourceLabel()
      const text = currentPromptText()
      return { label: source.label, chars: text.length, found: text.length > 0 }
    },
  })

  installCommand(ctx, state)
}
