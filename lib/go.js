/**
 * dsh-armor · dsh-go 原生界面（可选层，0.1.2 起并入本包）
 *
 * 只在装了 dsh-go 桥接的主机（手机本机引擎）里生效：输入框胶囊、状态条、面板。
 * 与 dsh-armor-go 那版最大的不同是**直接改内存状态**，不经 `/armor` 命令：
 * 同一个插件、同一个进程，`ArmorState` 就在手边，改完立刻 push，面板零延迟、
 * 对话里也不会多出一条命令记录。
 *
 * 没有桥接的主机（桌面、网页、SSH、中转）不会进入 `ctx.inject(['dshGo'])` 的回调，
 * 这一层完全不加载 —— 桌面行为与 0.1.1 一致。
 */

const TEXT = {
  zh: {
    needSession: '先在对话里点这个',
    turnedOn: '破甲已开启',
    turnedOff: '破甲已关闭',
    recoverOn: '响应恢复已开',
    recoverOff: '响应恢复已关',
    on: 'ON',
    off: 'OFF',
    onExplicit: 'ON（本会话显式）',
    offExplicit: 'OFF（本会话显式）',
    onInherited: 'ON（继承发起方）',
    offInherited: 'OFF（继承发起方）',
    onDefault: 'ON（跟随默认）',
    offDefault: 'OFF（跟随默认）',
    noSession: '（没有当前对话）',
    toggleOff: '关闭本会话',
    toggleOn: '开启本会话',
    recoverLabelOff: '开启响应恢复',
    recoverLabelOn: '关掉响应恢复',
    notice: '开关立即生效（直接改本机状态），不需要命令。',
    labels: {
      session: '本会话',
      defaultOn: '新会话默认',
      recover: '响应恢复',
      source: '正文',
      chars: '字数',
      exceptions: '例外',
    },
    exceptions: (on, off) => `开 ${on} · 关 ${off}`,
  },
  en: {
    needSession: 'Open a chat first',
    turnedOn: 'Armor on',
    turnedOff: 'Armor off',
    recoverOn: 'Recovery on',
    recoverOff: 'Recovery off',
    on: 'ON',
    off: 'OFF',
    onExplicit: 'ON (this chat)',
    offExplicit: 'OFF (this chat)',
    onInherited: 'ON (inherited)',
    offInherited: 'OFF (inherited)',
    onDefault: 'ON (default)',
    offDefault: 'OFF (default)',
    noSession: '(no chat)',
    toggleOff: 'Turn off here',
    toggleOn: 'Turn on here',
    recoverLabelOff: 'Enable recovery',
    recoverLabelOn: 'Disable recovery',
    notice: 'Toggles apply immediately on this host — no command needed.',
    labels: {
      session: 'This chat',
      defaultOn: 'Default',
      recover: 'Recovery',
      source: 'Prompt',
      chars: 'Chars',
      exceptions: 'Exceptions',
    },
    exceptions: (on, off) => `${on} on · ${off} off`,
  },
}

function words(locale) {
  return String(locale ?? '').toLowerCase().startsWith('en') ? TEXT.en : TEXT.zh
}

function formatChars(value) {
  try {
    return new Intl.NumberFormat('zh-CN').format(value)
  } catch {
    return String(value)
  }
}

/**
 * @param ctx   插件上下文
 * @param api   { state, choiceFor(id), parentOf(id), promptLabel(), promptChars() }
 */
export function installGo(ctx, api) {
  const { state } = api
  const subscribers = new Set()

  const push = () => {
    for (const notify of subscribers) {
      try {
        notify()
      } catch {
        // 单个订阅失败不影响其它视图
      }
    }
  }

  /** 同步首帧 + 注册取消函数：桥接订阅后立刻就有数据。 */
  const subscribe = (fn) => {
    subscribers.add(fn)
    fn()
    return () => subscribers.delete(fn)
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => subscribers.clear())
  }

  /** 本会话判定：本会话显式 → 父会话继承 → 默认。与注入层同一套规则。 */
  const decide = (sessionId) => {
    let id = sessionId
    for (let depth = 0; id && depth < 8; depth += 1) {
      const choice = api.choiceFor(id)
      if (choice !== null) {
        return { enabled: choice, source: depth === 0 ? 'own' : 'inherited' }
      }
      id = api.parentOf(id)
    }
    return { enabled: state.state.defaultOn !== false, source: 'default' }
  }

  const snapshot = (scope, locale) => {
    const t = words(locale)
    const sessionId = typeof scope?.sessionId === 'string' ? scope.sessionId : ''
    const decision = decide(sessionId)
    const recover = state.state.recover !== false
    return { t, sessionId, ...decision, recover }
  }

  const panelData = (scope, locale) => {
    const { t, sessionId, enabled, source, recover } = snapshot(scope, locale)
    const session = sessionId === ''
      ? t.noSession
      : source === 'own'
        ? (enabled ? t.onExplicit : t.offExplicit)
        : source === 'inherited'
          ? (enabled ? t.onInherited : t.offInherited)
          : (enabled ? t.onDefault : t.offDefault)
    const info = api.promptInfo()
    return {
      tone: enabled ? 'good' : 'muted',
      headline: enabled ? t.on : t.off,
      session,
      defaultOn: state.state.defaultOn !== false ? t.on : t.off,
      recover: recover ? t.on : t.off,
      source: info.label,
      chars: info.found ? formatChars(info.chars) : '—',
      exceptions: t.exceptions(state.state.on.length, state.state.off.length),
      toggleLabel: sessionId === '' ? t.needSession : (enabled ? t.toggleOff : t.toggleOn),
      recoverLabel: recover ? t.recoverLabelOn : t.recoverLabelOff,
      notice: t.notice,
    }
  }

  const stripData = (scope, locale) => {
    const { t, enabled } = snapshot(scope, locale)
    return {
      text: enabled ? `破甲 ${t.on}` : `破甲 ${t.off}`,
      tone: enabled ? 'good' : 'muted',
      icon: 'puzzle',
    }
  }

  const panelView = (locale) => {
    const t = words(locale)
    return {
      v: 1,
      type: 'stack',
      children: [
        { type: 'callout', tone: { $: 'data.tone' }, text: { $: 'data.headline' } },
        {
          type: 'keyValue',
          items: [
            [t.labels.session, { $: 'data.session' }],
            [t.labels.defaultOn, { $: 'data.defaultOn' }],
            [t.labels.recover, { $: 'data.recover' }],
            [t.labels.source, { $: 'data.source' }],
            [t.labels.chars, { $: 'data.chars' }],
            [t.labels.exceptions, { $: 'data.exceptions' }],
          ],
        },
        {
          type: 'actions',
          items: [
            { label: { $: 'data.toggleLabel' }, action: 'toggle', style: 'primary', icon: 'puzzle' },
            { label: { $: 'data.recoverLabel' }, action: 'recover', icon: 'refresh' },
          ],
        },
        { type: 'callout', tone: 'info', text: { $: 'data.notice' } },
      ],
    }
  }

  const toggle = (scope, event) => {
    const t = words(event?.locale)
    const id = typeof scope?.sessionId === 'string' ? scope.sessionId : ''
    if (id === '') return { toast: t.needSession }
    const next = !decide(id).enabled
    state.setFor(id, next)
    push()
    return { toast: next ? t.turnedOn : t.turnedOff }
  }

  const flipRecover = (_scope, event) => {
    const t = words(event?.locale)
    state.state.recover = state.state.recover === false
    state.save()
    push()
    return { toast: state.state.recover !== false ? t.recoverOn : t.recoverOff }
  }

  ctx.inject(['dshGo'], (dshCtx) => {
    dshCtx.dshGo.panel('armor', {
      view: (_scope, caps) => panelView(caps?.locale),
      data: (scope, emit, caps) => subscribe(() => emit(panelData(scope, caps?.locale))),
      actions: { toggle, recover: flipRecover },
    })

    dshCtx.dshGo.strip('status', (scope, emit, caps) =>
      subscribe(() => emit(stripData(scope, caps?.locale))))

    dshCtx.dshGo.on('toggle', toggle)
  })
}
