#!/usr/bin/env node
/**
 * dsh-armor 安装器 —— 只做三件事：
 *   1. 把插件复制进 <profile>/node_modules/dsh-armor（pnpm 的 file: 链接存在时就跳过复制）
 *   2. 在 <profile>/cordis.patch.yml 插一行挂载（幂等）
 *   3. 在 <profile>/package.json 记一条 file: 依赖，并把 dsh-purge-community 从 bundles 里摘掉
 *
 * 所有改动都先备份成 *.bak-dsh-armor-<时间戳>。--uninstall 原样撤回。
 *
 * 用法：
 *   node install.mjs                 # 安装（默认 profile: desktop）
 *   node install.mjs --keep-purge    # 安装，但保留 dsh-purge 在 bundles 里
 *   node install.mjs --profile web   # 指定 profile
 *   node install.mjs --dry-run       # 只打印将要做什么
 *   node install.mjs --uninstall     # 卸载并恢复 dsh-purge 的挂载
 */

import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE_ROOT = dirname(fileURLToPath(import.meta.url))
const ENTRY_FILES = ['lib', 'prompt.md', 'package.json', 'cordis.patch.yml', 'locale', 'icon.svg', 'README.md']
const PLUGIN_NAME = 'dsh-armor'
const LEGACY_PLUGIN = 'dsh-purge-community'

const argv = process.argv.slice(2)
const flag = (name) => argv.includes(`--${name}`)
const option = (name, fallback) => {
  const index = argv.indexOf(`--${name}`)
  if (index < 0) return fallback
  const value = argv[index + 1]
  return value && !value.startsWith('--') ? value : fallback
}

if (flag('help')) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 20).join('\n'))
  process.exit(0)
}

const dryRun = flag('dry-run')
const uninstall = flag('uninstall')
const keepPurge = flag('keep-purge')
const profileName = option('profile', 'desktop')
const dshHome = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh')
const profileDir = join(dshHome, 'profiles', profileName)
const profilePackage = join(profileDir, 'package.json')
const profilePatch = join(profileDir, 'cordis.patch.yml')
const installDir = join(profileDir, 'node_modules', PLUGIN_NAME)
const stamp = new Date().toISOString().replace(/[:.]/g, '-')

const log = (message) => console.log(`${dryRun ? '[dry-run] ' : ''}${message}`)

function die(message) {
  console.error(`\n✗ ${message}`)
  process.exit(1)
}

function backup(file) {
  if (!existsSync(file)) return
  const target = `${file}.bak-dsh-armor-${stamp}`
  if (dryRun) {
    log(`备份 ${file} → ${target}`)
    return
  }
  writeFileSync(target, readFileSync(file))
  log(`备份 ${file} → ${target}`)
}

function writeFile(file, text) {
  if (dryRun) {
    log(`写入 ${file}（${text.length} 字符）`)
    return
  }
  writeFileSync(file, text, 'utf8')
  log(`写入 ${file}`)
}

if (!existsSync(profileDir)) die(`找不到 profile 目录：${profileDir}\n用 --profile <name> 指定 profile，或检查 DSH_HOME。`)

const patchBlock = [
  '',
  '# ── 破甲模式（dsh-armor）：把破甲正文当 system prompt 段注入 + /armor 命令按会话开关 ──',
  '# 不写宿主文件、不打补丁；删掉这一行即彻底撤掉破甲能力。',
  '- insert:',
  '    - id: dsh-armor',
  "      name: 'dsh-armor'",
  '',
].join('\n')

// ── cordis.patch.yml ────────────────────────────────────────────────────────────
function patchComposition() {
  const original = existsSync(profilePatch) ? readFileSync(profilePatch, 'utf8') : ''
  if (uninstall) {
    if (!original.includes(`name: '${PLUGIN_NAME}'`) && !original.includes(`name: ${PLUGIN_NAME}`)) {
      log('cordis.patch.yml 里没有 dsh-armor 行，跳过')
      return
    }
    backup(profilePatch)
    const cleaned = original
      .replace(/\n# ── 破甲模式（dsh-armor）[^\n]*\n(#[^\n]*\n)?- insert:\n {4}- id: dsh-armor\n {6}name: '[^']*'\n?/g, '\n')
      .replace(/\n- insert:\n {4}- id: dsh-armor\n {6}name: '[^']*'\n?/g, '\n')
    writeFile(profilePatch, cleaned.replace(/\n{3,}/g, '\n\n'))
    return
  }
  if (original.includes(`name: '${PLUGIN_NAME}'`) || original.includes(`name: ${PLUGIN_NAME}`)) {
    log('cordis.patch.yml 已含 dsh-armor 行，跳过')
    return
  }
  backup(profilePatch)
  writeFile(profilePatch, `${original.replace(/\s*$/, '\n')}${patchBlock}`)
}

// ── package.json ───────────────────────────────────────────────────────────────
function patchProfilePackage() {
  const pkg = JSON.parse(readFileSync(profilePackage, 'utf8'))
  pkg.dependencies = pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {}
  const bundles = Array.isArray(pkg.dsh?.profile?.bundles) ? pkg.dsh.profile.bundles : []
  let changed = false

  if (uninstall) {
    if (PLUGIN_NAME in pkg.dependencies) {
      delete pkg.dependencies[PLUGIN_NAME]
      changed = true
    }
    if (!bundles.includes(LEGACY_PLUGIN) && !keepPurge) {
      pkg.dsh = pkg.dsh && typeof pkg.dsh === 'object' ? pkg.dsh : {}
      pkg.dsh.profile = pkg.dsh.profile && typeof pkg.dsh.profile === 'object' ? pkg.dsh.profile : {}
      pkg.dsh.profile.bundles = [...bundles, LEGACY_PLUGIN]
      changed = true
      log(`恢复 ${LEGACY_PLUGIN} 到 bundles`)
    }
  } else {
    const wanted = `file:${PACKAGE_ROOT.replace(/\\/g, '/')}`
    if (pkg.dependencies[PLUGIN_NAME] !== wanted) {
      pkg.dependencies[PLUGIN_NAME] = wanted
      changed = true
      log(`package.json dependencies["${PLUGIN_NAME}"] = ${wanted}`)
    }
    if (!keepPurge && bundles.includes(LEGACY_PLUGIN)) {
      pkg.dsh.profile.bundles = bundles.filter((item) => item !== LEGACY_PLUGIN)
      changed = true
      log(`package.json bundles 移除 ${LEGACY_PLUGIN}（不再加载它，启动更快）`)
    }
  }

  if (!changed) {
    log('package.json 无需改动')
    return
  }
  backup(profilePackage)
  writeFile(profilePackage, `${JSON.stringify(pkg, null, 2)}\n`)
}

// ── node_modules 副本 ──────────────────────────────────────────────────────────
function copyFiles() {
  if (uninstall) {
    if (!existsSync(installDir)) {
      log('node_modules/dsh-armor 不存在，跳过')
      return
    }
    const isLink = (() => {
      try {
        return lstatSync(installDir).isSymbolicLink()
      } catch {
        return false
      }
    })()
    if (dryRun) {
      log(`删除 ${installDir}${isLink ? '（符号链接，只删链接）' : ''}`)
      return
    }
    // 链接只删链接本身；对 junction 递归删可能一路跟到源目录。
    if (isLink) rmSync(installDir, { force: true })
    else rmSync(installDir, { recursive: true, force: true })
    log(`删除 ${installDir}`)
    return
  }

  const isLink = existsSync(installDir) && (() => {
    try {
      return lstatSync(installDir).isSymbolicLink()
    } catch {
      return false
    }
  })()

  if (isLink) {
    log(`node_modules/${PLUGIN_NAME} 已是指向本目录的链接，跳过复制`)
    return
  }
  if (dryRun) {
    log(`复制插件文件 → ${installDir}`)
    return
  }
  if (existsSync(installDir)) rmSync(installDir, { recursive: true, force: true })
  mkdirSync(installDir, { recursive: true })
  for (const entry of ENTRY_FILES) {
    const from = join(PACKAGE_ROOT, entry)
    if (!existsSync(from)) continue
    cpSync(from, join(installDir, entry), { recursive: true })
  }
  log(`复制插件文件 → ${installDir}`)
}

copyFiles()
patchComposition()
patchProfilePackage()

console.log('')
if (uninstall) {
  console.log('✓ 已卸载 dsh-armor。重启 DSH 后破甲模式消失，dsh-purge 恢复挂载。')
} else {
  console.log('✓ dsh-armor 已装好。重启 DSH 生效。')
  console.log('')
  console.log('用法（会话内）：')
  console.log('  /armor            本会话开↔关')
  console.log('  /armor on|off     显式设置本会话')
  console.log('  /armor status     看状态 / 正文来源 / 字数')
  console.log('  /armor default on|off   改新会话默认值')
  console.log('  /armor reload     重读 $DSH_HOME/dsh-armor/prompt.md 或 $DSH_HOME/prompt-inject.md')
  console.log('')
  console.log(`正文覆盖文件（可选）：${join(dshHome, 'dsh-armor', 'prompt.md')}`)
  console.log(`状态文件：${join(dshHome, 'dsh-armor', 'state.json')}`)
}
