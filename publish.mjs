#!/usr/bin/env node
/**
 * 把 dsh-armor 推到这个账号的私有远端。
 *
 * 用法：
 *   node publish.mjs https://github.com/<you>/dsh-armor-private.git   # 首次：建 origin 并推送
 *   node publish.mjs                                                  # 之后：提交 + 推送
 *   node publish.mjs --gh                                             # 让 GitHub CLI 建私有库并推送
 *   node publish.mjs --status                                         # 只看当前状态
 *
 * 远端地址会被写进 .remote-url（已在 .gitignore 里），下次不用再给。
 * 推送认证走你机器上的 git 凭据（HTTPS 会弹登录窗，或事先配好 token / SSH）。
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const wantStatus = args.includes('--status')
const wantGh = args.includes('--gh')
const urlArg = args.find((a) => !a.startsWith('--'))

function sh(command, argv, { allowFailure = false, capture = false } = {}) {
  const result = spawnSync(command, argv, {
    cwd: ROOT,
    stdio: capture ? 'pipe' : 'inherit',
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })
  if (capture) {
    const text = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
    if (result.status !== 0 && !allowFailure) throw new Error(`${command} ${argv.join(' ')} 失败：${text}`)
    return { status: result.status, text }
  }
  if (result.status === 0) return { status: 0, text: '' }
  if (allowFailure) return { status: result.status, text: '' }
  throw new Error(`${command} ${argv.join(' ')} 退出码 ${result.status}`)
}

const git = (argv, options) => sh('git', argv, options)

try {
  const version = sh('git', ['--version'], { capture: true })
  console.log(version.text)
} catch (error) {
  console.error('\n✗ 没找到 git。先装 Git for Windows（https://git-scm.com/download/win），再重跑。')
  process.exit(1)
}

const hasRepo = existsSync(join(ROOT, '.git'))
const remoteFile = join(ROOT, '.remote-url')
const savedUrl = existsSync(remoteFile) ? readFileSync(remoteFile, 'utf8').trim() : ''
const url = urlArg || savedUrl

if (wantStatus) {
  console.log(`仓库：${hasRepo ? '已初始化' : '未初始化'}`)
  if (hasRepo) {
    try {
      console.log(`远端：${git(['remote', 'get-url', 'origin'], { capture: true }).text}`)
    } catch {
      console.log('远端：未设置')
    }
    console.log(git(['status', '--short', '--branch'], { capture: true }).text || '（工作区干净）')
  }
  process.exit(0)
}

if (!hasRepo) {
  git(['init', '-b', 'main'])
  console.log('已 git init（branch: main）')
}

if (url) {
  writeFileSync(remoteFile, `${url}\n`, 'utf8')
  const existing = git(['remote'], { capture: true }).text.split(/\s+/).filter(Boolean)
  if (existing.includes('origin')) git(['remote', 'set-url', 'origin', url])
  else git(['remote', 'add', 'origin', url])
  console.log(`origin → ${url}`)
} else if (wantGh) {
  const gh = sh('gh', ['--version'], { capture: true, allowFailure: true })
  if (gh.status !== 0) {
    console.error('\n✗ 没找到 GitHub CLI。装好并 `gh auth login` 后再跑，或直接给仓库 URL。')
    process.exit(1)
  }
  const auth = sh('gh', ['auth', 'status'], { capture: true, allowFailure: true })
  if (auth.status !== 0) {
    console.error('\n✗ gh 还没登录。先运行：gh auth login')
    process.exit(1)
  }
}

git(['add', '-A'])
const dirty = git(['status', '--porcelain'], { capture: true }).text.trim()
if (dirty === '') {
  console.log('没有新改动，跳过提交')
} else {
  git(['commit', '-m', `chore: sync ${new Date().toISOString().slice(0, 10)}`])
}

if (wantGh && !url) {
  const gh = (argv) => sh('gh', argv, { capture: false })
  const created = spawnSync('gh', ['repo', 'create', 'dsh-armor-private', '--private', '--source', '.', '--remote', 'origin', '--push'], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
  if (created.status !== 0) {
    console.error('\n✗ gh repo create 失败。可以改成：先在网页建私有库，再把 URL 传给本脚本。')
    process.exit(1)
  }
  console.log('\n✓ 私有库已创建并推送。')
  process.exit(0)
}

if (!url && !savedUrl) {
  console.log('\n本地提交完成。还差一个远端：')
  console.log('  1) 在 GitHub/Gitee 网页上新建一个 Private 仓库（不要勾 README）；')
  console.log('  2) 重跑：node publish.mjs <仓库URL>')
  process.exit(0)
}

git(['push', '-u', 'origin', 'main'])
console.log('\n✓ 已推送到远端私有库。')
