// /voice-notify: muting, and setting up, checking and removing what lives
// outside the plugin (the engine at logon, the hotkey).

import type { EngineInterface } from 'claude-code'

import {
  LAUNCHD_LABEL,
  SYSTEMD_UNIT,
  fillTemplate,
  fromScript,
  installScriptArgv,
  plistPath,
  systemdValue,
  unitPath,
  windowsInstallArgs,
  xml,
} from './autostart'
import { engineVersion, findEngine, startEngine, waitEngine } from './engine'
import { generatePhrases, phraseState, remakeAfter } from './generate'
import { background, context, detectOs, homeRoot, isMuted, loadConfig, removeFiles, run, writeLog } from './io'
import { slashPath, winPath } from './os'
import type { Os } from './os'
import type { Ctx, Runtime } from './runtime'
import { findLinuxPlayer, hushed, speakPhrase } from './speak'
import {
  HINT,
  INSTALL_HINT,
  LEGACY_BIN,
  LEGACY_STATE_DIRS,
  creditLine,
  doctorReport,
  ng,
  ok,
  parseCommand,
  step,
  strayInterim,
  unknownArg,
  voiceStatus,
  warn,
} from './setup'
import type { SetupAction, VoiceAction } from './setup'
import { isErrorLine } from './store'
import type { FoundEngine } from './voicevox'

export async function runCommand($: EngineInterface, rt: Runtime, args: string): Promise<string> {
  const cmd = parseCommand(args)
  if (!cmd) return unknownArg(args)
  return cmd.kind === 'voice' ? runVoice($, rt, cmd.action) : runSetup($, rt, cmd.action)
}

async function runVoice($: EngineInterface, rt: Runtime, action: VoiceAction): Promise<string> {
  const ctx = await context($, rt)
  if (!ctx) return `config.json を読めません。${HINT.doctor} で確かめてください。`
  const muted = await isMuted($, ctx.root)
  if (action === 'status') return voiceStatus(ctx.cfg, ctx.os, muted)
  const mute = action === 'toggle' ? !muted : action === 'mute'
  // In effect before it is said, so nothing else is read meanwhile. Not said
  // in a call (the microphone in use), like any other clip.
  if (mute) await $.fs.write(`${ctx.root}/state/mute`, new Date(await $.clock.now()).toISOString())
  else await removeFiles($, [`${ctx.root}/state/mute`])
  await writeLog($, ctx, 'INFO', 'voice', '手動ミュートを切り替え')
  const why = await hushed($, ctx)
  if (why) await writeLog($, ctx, 'INFO', 'voice', `無音化: ${why}`)
  else await speakPhrase($, ctx, 'final', [mute ? 'mute' : 'unmute'], 'voice')
  return mute ? '音声通知: 停止しました' : '音声通知: 再開しました'
}

async function runSetup($: EngineInterface, rt: Runtime, action: SetupAction): Promise<string> {
  const root = await homeRoot($)
  if (!root) return ng('ホームが決まりません（USERPROFILE も HOME もありません）')
  // Removing works even with a broken config.json.
  if (action === 'remove') return (await removeAutostartAndHotkey($, root, await detectOs($, rt))).join('\n')
  const ctx = await context($, rt)
  if (!ctx) {
    const loaded = await loadConfig($, root)
    const why = 'error' in loaded ? loaded.error : ''
    return [step('設定（config.json）'), ng(`config.json を読めません（${why}）。直してから、もう一度実行してください: ${root}/config.json`)].join('\n')
  }
  return (action === 'doctor' ? await doctor($, ctx) : await install($, ctx, action === 'force')).join('\n')
}

async function legacyFiles($: EngineInterface, root: string): Promise<string[]> {
  const out: string[] = []
  for (const d of LEGACY_STATE_DIRS) {
    try {
      for (const f of await $.fs.list(`${root}/state/${d}`)) if (f.kind === 'file') out.push(`${root}/state/${d}/${f.name}`)
    } catch {
      // Not there.
    }
  }
  for (const f of LEGACY_BIN) if (await $.fs.exists(`${root}/bin/${f}`)) out.push(`${root}/bin/${f}`)
  return out
}

async function install($: EngineInterface, ctx: Ctx, force: boolean): Promise<string[]> {
  const port = ctx.cfg.enginePort
  const out = ['voice-notify を導入します', `ホーム: ${ctx.root}`, step('1. ホーム'), ok(`config.json: ${ctx.root}/config.json`)]
  const legacy = await legacyFiles($, ctx.root)
  if (legacy.length) {
    out.push((await removeFiles($, legacy)) ? ok(`0.2.0 の残りを消しました（${legacy.length} 件）`) : warn(`0.2.0 の残りを消せないものがありました（${legacy.length} 件のうち）。${ctx.root}/state と bin を確かめてください`))
  }
  out.push(step('2. VOICEVOX'))
  const engine = await findEngine($, ctx.cfg, ctx.os)
  if (!engine) {
    out.push(ng(`VOICEVOX が見つかりません。次の方法で導入してから、もう一度 ${HINT.setup} を実行してください。`), `   ${INSTALL_HINT[ctx.os]}`)
    if (ctx.os !== 'linux') out.push('   別の場所に入れた場合は、config.json の enginePath に ENGINE（vv-engine の run）の絶対パスを書いてください。')
    return out
  }
  out.push(ok(engine.path ?? `場所は不明（port ${port} で応答あり）`))
  out.push(step('3. ENGINE の起動'))
  if (engine.running) out.push(ok(`すでに起動済み (port ${port})`))
  else if (engine.path && (await startEngine($, ctx.cfg, ctx.os, engine.path))) out.push(ok('起動しました'))
  else {
    out.push(ng('ENGINE が起動しませんでした（60秒待っても応答なし）'))
    return out
  }
  // Before the phrases: registering may restart the engine that makes them.
  out.push(...(await installAutostartAndHotkey($, ctx, engine)))
  out.push(step('5. 定型フレーズ'))
  if (!(await waitEngine($, port))) {
    out.push(ng(`ENGINE が応答しないので、作っていません（60秒待っても応答なし）。もう一度 ${force ? HINT.force : HINT.setup} を実行してください`))
    return out
  }
  const st = await phraseState($, ctx)
  if (!force && st.current && st.missing === 0) out.push(ok(`生成済み（作り直すときは ${HINT.force}）`))
  // One that makes them all from these settings is what `force` asks for.
  else if (st.busy && force && !st.progress?.isRemake) {
    void background($, ctx.rt, 'phrases', remakeAfter($, ctx))
    out.push(ok('足りないフレーズを生成中です。終わりしだい、すべて作り直します（このセッションは開いたままにしてください）'))
  } else if (st.busy) out.push(ok(`生成中です（${st.progress?.done ?? 0}/${st.total}）`))
  else {
    void background($, ctx.rt, 'phrases', generatePhrases($, ctx, force))
    out.push(ok(`裏で生成を始めました（初回は数分）。進み具合は ${HINT.doctor} の「定型フレーズ」で確認できます`))
  }
  out.push('', '導入しました。音声通知は、このセッションからすぐ有効です。', `  診断: ${HINT.doctor}`, `  撤去: ${HINT.remove}`)
  return out
}

// Reports only; changes nothing.
async function doctor($: EngineInterface, ctx: Ctx): Promise<string[]> {
  const port = ctx.cfg.enginePort
  const curl = await run($, [ctx.os === 'windows' ? 'curl.exe' : 'curl', '--version'])
  const log = await $.fs.read(`${ctx.root}/notify.log`).catch(() => '')
  const engine = await findEngine($, ctx.cfg, ctx.os)
  return doctorReport({
    pluginRoot: $.plugin.root,
    root: ctx.root,
    os: ctx.os,
    player: ctx.os === 'linux' ? await findLinuxPlayer($, ctx.rt) : null,
    curl: curl.exitCode === 0 ? (curl.stdout.split('\n')[0] ?? '').trim() : null,
    engine,
    port,
    version: await engineVersion($, port),
    phrases: await phraseState($, ctx),
    autostart: await autostartStatus($, ctx, engine?.path ?? null),
    muted: await isMuted($, ctx.root),
    hushed: await hushed($, ctx),
    strayVoice: strayInterim(ctx.cfg),
    legacy: (await legacyFiles($, ctx.root)).length,
    errors: log.trimEnd().split('\n').slice(-200).filter(isErrorLine),
    credit: creditLine(ctx.cfg),
  })
}

// ---- The engine at logon, and the hotkey ----

// Windows' task and hotkey go through install.ps1 (ScheduledTask and
// WScript.Shell are reachable only from PowerShell).
async function installScript($: EngineInterface, args: readonly string[]): Promise<string[]> {
  const r = await run($, installScriptArgv($.plugin.root, args), { timeoutMs: 60_000 })
  return r.exitCode === 0 ? fromScript(r.stdout) : [ng(`install.ps1 が失敗: ${r.stderr.trim() || r.exitCode}`)]
}

async function homeDir($: EngineInterface): Promise<string> {
  return slashPath((await $.env.get('HOME')) ?? '')
}

async function guiDomain($: EngineInterface): Promise<string> {
  return `gui/${(await run($, ['id', '-u'])).stdout.trim()}`
}

// The plist or the unit that starts the engine at `exe` (macOS, Linux).
async function autostartFile($: EngineInterface, ctx: Ctx, exe: string): Promise<string> {
  const values = { LABEL: LAUNCHD_LABEL, RUN: exe, DIR: exe.slice(0, exe.lastIndexOf('/')), PORT: String(ctx.cfg.enginePort) }
  const [name, escape] = ctx.os === 'macos' ? (['macos/voice-notify-engine.plist', xml] as const) : (['linux/voice-notify-engine.service', systemdValue] as const)
  return fillTemplate(await $.fs.read(`${$.plugin.root}/scripts/${name}`), values, escape)
}

// Registers the plist with launchd: bootstrap's failure, or null. A job
// already loaded from the same plist is left alone, as taking it out stops the
// engine it runs. One taken out is waited on: bootstrap fails while the old
// one is still ending.
async function registerLaunchd($: EngineInterface, plist: string, text: string): Promise<string | null> {
  const domain = await guiDomain($)
  const job = `${domain}/${LAUNCHD_LABEL}`
  const loaded = async () => (await run($, ['launchctl', 'print', job])).exitCode === 0
  const same = (await $.fs.read(plist).catch(() => null)) === text
  if (await loaded()) {
    if (same) return null
    await run($, ['launchctl', 'bootout', job])
    for (let i = 0; i < 20 && (await loaded()); i++) await $.clock.sleep(500)
  }
  if (!same) await $.fs.write(plist, text)
  const r = await run($, ['launchctl', 'bootstrap', domain, plist])
  return r.exitCode === 0 ? null : r.stderr.trim() || `exit ${r.exitCode}`
}

async function installAutostartAndHotkey($: EngineInterface, ctx: Ctx, engine: FoundEngine): Promise<string[]> {
  const out = [step('4. ログオン時の ENGINE 起動とホットキー')]
  if (ctx.os === 'windows') return [...out, ...(await installScript($, windowsInstallArgs(ctx.root, ctx.cfg.hotKey, engine.path)))]
  if (!engine.path) return [...out, ok('外部の ENGINE（Docker など）を使うので、ログオン時の起動は登録しません')]
  const home = await homeDir($)
  const text = await autostartFile($, ctx, engine.path)
  if (ctx.os === 'macos') {
    const plist = plistPath(home)
    const failed = await registerLaunchd($, plist, text)
    out.push(failed === null ? ok(`launchd: ${plist}`) : ng(`launchctl bootstrap が失敗: ${failed}`))
  } else {
    const unit = unitPath(home)
    await $.fs.write(unit, text)
    await run($, ['systemctl', '--user', 'daemon-reload'])
    // From the next logon: an engine already answers here, and a second one
    // could not take its port and would be restarted over and over. Until
    // 0.4.4 setup did start one; it stops here if it is still at that.
    if ((await run($, ['systemctl', '--user', 'is-active', SYSTEMD_UNIT])).stdout.trim() === 'activating') await run($, ['systemctl', '--user', 'stop', SYSTEMD_UNIT])
    const r = await run($, ['systemctl', '--user', 'enable', SYSTEMD_UNIT])
    out.push(r.exitCode === 0 ? ok(`systemd: ${unit}`) : ng(`systemctl --user enable が失敗: ${r.stderr.trim()}`))
  }
  out.push(ok(`ホットキーは Windows だけです。ミュートは ${HINT.voice} を使ってください`))
  return out
}

async function removeAutostartAndHotkey($: EngineInterface, root: string, os: Os): Promise<string[]> {
  const out = ['voice-notify を撤去します（ホームは残します）']
  if (os === 'windows') return [...out, ...(await installScript($, ['-Action', 'remove', '-VHome', winPath(root)]))]
  const home = await homeDir($)
  if (os === 'macos') {
    await run($, ['launchctl', 'bootout', `${await guiDomain($)}/${LAUNCHD_LABEL}`])
    await removeFiles($, [plistPath(home)])
    out.push(ok('launchd の登録を外しました'))
  } else {
    await run($, ['systemctl', '--user', 'disable', '--now', SYSTEMD_UNIT])
    await removeFiles($, [unitPath(home)])
    await run($, ['systemctl', '--user', 'daemon-reload'])
    out.push(ok('systemd の登録を外しました'))
  }
  return out
}

async function autostartStatus($: EngineInterface, ctx: Ctx, exe: string | null): Promise<string[]> {
  const out = [step('常駐まわり')]
  if (ctx.os === 'windows') return [...out, ...(await installScript($, ['-Action', 'status', '-VHome', winPath(ctx.root)]))]
  const home = await homeDir($)
  if (ctx.os === 'macos') {
    const plist = plistPath(home)
    const loaded = (await run($, ['launchctl', 'print', `${await guiDomain($)}/${LAUNCHD_LABEL}`])).exitCode === 0
    if (!(await $.fs.exists(plist))) out.push(warn('ログオン時起動（launchd）なし'))
    else if (!loaded) out.push(warn(`ログオン時起動の登録が launchd に無い: ${plist}。${HINT.setup} で登録し直す`))
    else out.push(ok(`ログオン時起動（launchd）: ${plist}`))
  } else {
    const r = await run($, ['systemctl', '--user', 'is-enabled', SYSTEMD_UNIT])
    out.push(r.exitCode === 0 ? ok(`ログオン時起動（systemd）: ${r.stdout.trim()}`) : warn('ログオン時起動（systemd）なし'))
  }
  // One that starts an engine since moved, or on another port.
  const now = await $.fs.read(ctx.os === 'macos' ? plistPath(home) : unitPath(home)).catch(() => null)
  if (exe && now !== null && now !== (await autostartFile($, ctx, exe))) out.push(warn(`ログオン時起動の内容が、今の ENGINE の場所・ポートかこの版と違う。${HINT.setup} をもう一度実行する`))
  return out
}
