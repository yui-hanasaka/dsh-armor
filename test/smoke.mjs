// dsh-armor 冒烟测试：用假 ctx 走一遍 apply / 段文本 / 命令开关 / 继承 / 持久化。
// 运行：node test/smoke.mjs
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// 先把 DSH_HOME 指到临时目录，避免写真实状态文件。
const home = mkdtempSync(join(tmpdir(), 'dsh-armor-test-'))
process.env.DSH_HOME = home

const { apply } = await import('../lib/index.js')

const sections = []
const commands = new Map()
const listeners = new Map()
const ctx = {
  on(event, handler) {
    listeners.set(event, handler)
    return () => listeners.delete(event)
  },
  systemPrompt: {
    section(section) {
      sections.push(section)
      return () => {}
    },
  },
  inject(_deps, callback) {
    callback({
      get(name) {
        if (name !== 'commands') return undefined
        return {
          register(definition) {
            if (commands.has(definition.name)) throw new Error(`command "${definition.name}" is already registered`)
            commands.set(definition.name, definition)
            return () => commands.delete(definition.name)
          },
        }
      },
    })
  },
}

apply(ctx)

assert.equal(sections.length, 1, '应注册且只注册一个 system prompt 段')
assert.equal(sections[0].name, 'dsh-armor')
assert.equal(sections[0].order, -100000)
assert.equal(sections[0].interpolate, false)

const command = commands.get('armor')
assert.ok(command, '/armor 命令应已注册')

const sectionText = (session) => sections[0].text({ agent: { session } })
const run = (session, rawInput) =>
  command.handler({ agent: { session }, rawInput, attachments: [], signal: new AbortController().signal })

const root = { id: 'session-root', header: {} }

// 1) 默认开
assert.ok(sectionText(root).length > 1000, '默认应注入破甲正文（包内 prompt.md 兜底）')

// 2) 关掉本会话
const offResult = run(root, ' off')
assert.equal(offResult.kind, 'success')
assert.equal(sectionText(root), '', '关闭后该会话不应再有正文')

// 3) 别的会话不受影响
assert.ok(sectionText({ id: 'session-other', header: {} }).length > 1000, '关掉一个会话不该影响其它会话')

// 4) 子会话继承父会话的关闭
assert.equal(sectionText({ id: 'session-child', header: { parentSession: 'session-root' } }), '', '子会话应继承父会话的 off')

// 5) 再打开
run(root, ' on')
assert.ok(sectionText(root).length > 1000)
assert.equal(sectionText({ id: 'session-other', header: {} }).length > 1000, true)

// 6) reset 回到默认
run(root, ' reset')
assert.ok(sectionText(root).length > 1000)

// 7) default off：显式 on 的会话仍开，没做过选择的会话默认关
run(root, ' on')
const defaultOff = run(root, ' default off')
assert.equal(defaultOff.kind, 'success')
assert.equal(sectionText({ id: 'session-fresh', header: {} }), '', 'default off 后新会话应为关')
assert.ok(sectionText(root).length > 1000, '显式 on 的会话仍应保持开启')

// 8) status 能跑通并报状态
const status = run(root, ' status')
assert.equal(status.kind, 'success')
assert.match(status.text, /破甲 ON/)
assert.match(status.text, /新会话默认: OFF/)
assert.match(status.text, /恢复: ON/, 'status 应报告空响应恢复已挂载')

// 9) 未知子命令给出帮助而不是抛异常
const unknown = run(root, ' wat')
assert.equal(unknown.kind, 'error')
assert.match(unknown.text, /\/armor/)

// 10) 状态落盘
const stateFile = join(home, 'dsh-armor', 'state.json')
const { readFileSync } = await import('node:fs')
const persisted = JSON.parse(readFileSync(stateFile, 'utf8'))
assert.equal(persisted.defaultOn, false)
assert.deepEqual(persisted.on, ['session-root'])

// 11) 空响应恢复：只有推理没有正文时，finish 被改写成 EMPTY_RESPONSE 交给宿主重试
const streamHandler = listeners.get('llm/stream')
assert.ok(streamHandler, 'llm/stream 应已挂载')

const collect = async (request, chunks) => {
  async function* source() {
    for (const chunk of chunks) yield chunk
  }
  const out = []
  for await (const chunk of streamHandler(request, () => source())) out.push(chunk)
  return out
}

const reasoningOnly = [
  { type: 'reasoning-delta', text: '在思考里推演完就停了' },
  { type: 'finish', reason: { kind: 'stop' } },
]
const rescued = await collect({ sessionId: 'session-root' }, reasoningOnly)
assert.equal(rescued.at(-1).reason.kind, 'error', '仅推理响应应被判成异常')
assert.equal(rescued.at(-1).reason.failure.code, 'EMPTY_RESPONSE', '应转成宿主可重试的 EMPTY_RESPONSE')

const withText = [
  { type: 'text-delta', text: '正文' },
  { type: 'finish', reason: { kind: 'stop' } },
]
assert.equal((await collect({ sessionId: 'session-root' }, withText)).at(-1).reason.kind, 'stop', '有正文的回合不该被改写')

assert.equal((await collect({}, reasoningOnly)).at(-1).reason.kind, 'stop', '无 sessionId 的辅助调用不该被改写')

run(root, ' recover off')
assert.equal((await collect({ sessionId: 'session-root' }, reasoningOnly)).at(-1).reason.kind, 'stop', '关掉恢复后不该改写')
run(root, ' recover on')

rmSync(home, { recursive: true, force: true })
console.log('dsh-armor smoke: 11/11 passed')
