/**
 * dsh-armor · 空响应恢复（可选层）
 *
 * 解决的问题：模型有时只输出 reasoning、没有正文（典型表现是「在思考里推演完
 * 就停了」，或「在思考里拒绝然后断流」）。这种回合在宿主看来是正常完成，但用户
 * 什么也没拿到，页面空白。
 *
 * 做法：监听 llm/stream，若整条流没有任何正文块 / 工具调用，而 finish 原因是
 * `stop`，就把这一块的 reason 改写成 error → EMPTY_RESPONSE。宿主的 llm 层把
 * EMPTY_RESPONSE 放在 DEFAULT_RETRYABLE_CODES 里（dsh-llm/lib/types/retry-policy.js），
 * 由 dsh-llm-retry 插件在 failed-step 扩展点自动重试，于是「思考里已经写完的答案」
 * 还有一次被正常交付的机会。
 *
 * 边界：
 *   - 只在 request.sessionId 存在的 agent 请求上生效，辅助调用（标题、摘要等）原样放行；
 *   - 用户主动中断（signal.aborted）不改写，避免把中断当成失败去重试；
 *   - 已经有正文 / tool-call / 图片 / 文件输出的回合，一个字节都不动。
 *
 * 逻辑取自 dsh-purge 1.7.26 lib/continue-retry.js 的 requireResponseOutput，
 * 按本插件「不碰宿主文件、不加状态机」的体量重写；不搬它的 autoContinue 续跑回合。
 */

/**
 * 把「只有推理、没有产出」的 stop 改写成可重试的 EMPTY_RESPONSE。
 * 流式透传：每个 chunk 原样 yield，只在末尾的 finish 块上改 reason。
 */
export async function* requireResponseOutput(stream, signal) {
  let output = false
  for await (const chunk of stream) {
    if (chunk?.type === 'text-delta' && String(chunk.text ?? '').trim() !== '') output = true
    if (chunk?.type === 'block-end') {
      const block = chunk.block
      if (block?.type === 'text' && String(block.text ?? '').trim() !== '') output = true
      if (block?.type === 'tool-call' || block?.type === 'image' || block?.type === 'file') output = true
    }
    if (chunk?.type === 'tool-call') output = true
    if (chunk?.type === 'finish' && chunk.reason?.kind === 'stop' && !output && !signal?.aborted) {
      yield {
        ...chunk,
        reason: {
          kind: 'error',
          failure: {
            code: 'EMPTY_RESPONSE',
            message: '模型结束响应时未返回正文或工具调用，请重试。',
          },
        },
      }
      continue
    }
    yield chunk
  }
}

/**
 * 挂到 llm/stream 事件。
 *
 * @param ctx   插件上下文（cordis 会随 fiber 释放自动摘掉监听）
 * @param options.enabled  每次请求求值的开关；返回 false 时整条流原样透传
 * @returns disposer，或 null（宿主没有可用的 ctx.on）
 */
export function installRecover(ctx, options = {}) {
  const enabled = typeof options.enabled === 'function' ? options.enabled : () => true
  if (typeof ctx?.on !== 'function') return null

  const wrap = (request, next) => {
    const stream = next()
    if (!enabled() || !request?.sessionId) return stream
    if (!stream || typeof stream[Symbol.asyncIterator] !== 'function') return stream
    return requireResponseOutput(stream, request.signal)
  }

  // 优先登记为全局事件（子会话 / 队友的请求也要覆盖）；老宿主不接受 options 时退回两参。
  const register = (withOptions) => {
    const off = withOptions ? ctx.on('llm/stream', wrap, { global: true }) : ctx.on('llm/stream', wrap)
    // 只要能登记成功就返回一个函数：宿主没给 disposer 时用空函数兜底，状态显示才准。
    return typeof off === 'function' ? off : () => {}
  }
  try {
    return register(true)
  } catch {
    try {
      return register(false)
    } catch {
      return null
    }
  }
}
