import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { DEFAULT_CONFIG, defaultsText } from '../hooks/config'
import { jobsStamp, phraseJobs } from '../hooks/phrases'
import { PHRASE_CFG, PHRASE_USER, ROOT, world } from './world'
import type { World, WorldOptions } from './world'

function setup(on: On, opts: WorldOptions = {}): World {
  return world(on, { config: PHRASE_USER, ...opts })
}

async function settle(w: World) {
  for (let i = 0; i < 10; i++) await w.clock.settle()
}

async function run($: Engine, command: string, args = ''): Promise<string> {
  const r = await $.command.run({ command, args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as never)
  return (r as { text?: string }).text ?? ''
}

const synths = (w: World) => w.runs.filter(a => /^curl(\.exe)?$/.test(a[0]!) && a[1] !== '--version')

describe('voice-notify commands', () => {
  test('the session start registers both commands and makes the missing phrases', async ($, on) => {
    const w = setup(on)
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: ROOT } as never)
    await settle(w)
    expect(w.commands).toEqual(['voice-notify'])
    // An `off` typed mid-turn takes effect at once, before the turn's end is read.
    expect(w.registrations[0]).toMatchObject({ immediate: true })
    expect(synths(w)).toHaveLength(14)
    expect(w.files.get(`${ROOT}/state/phrases-stamp`)).toBe(jobsStamp(phraseJobs(PHRASE_CFG, ROOT), PHRASE_CFG))
  })

  test('filling in beside phrases of unknown settings (0.2.0, no stamp) leaves no stamp, so doctor asks for force', async ($, on) => {
    // 0.2.0's phrases lack the lead silence: with a stamp, doctor would not ask
    // for them to be remade, and their starts would go on being cut.
    const jobs = phraseJobs(PHRASE_CFG, ROOT)
    const w = setup(on, { files: Object.fromEntries(jobs.slice(1).map(j => [j.path, 'RIFF'])) })
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: ROOT } as never)
    await settle(w)
    expect(synths(w)).toHaveLength(1)
    expect(w.files.has(`${ROOT}/state/phrases-stamp`)).toBe(false)
    expect(await run($, 'voice-notify', 'doctor')).toMatch(/setup force で作り直す/)
  })

  test('filling in beside phrases made with the current settings keeps the stamp', async ($, on) => {
    const jobs = phraseJobs(PHRASE_CFG, ROOT)
    const stamp = jobsStamp(jobs, PHRASE_CFG)
    const w = setup(on, { files: { ...Object.fromEntries(jobs.slice(1).map(j => [j.path, 'RIFF'])), [`${ROOT}/state/phrases-stamp`]: stamp } })
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: ROOT } as never)
    await settle(w)
    expect(synths(w)).toHaveLength(1)
    expect(w.files.get(`${ROOT}/state/phrases-stamp`)).toBe(stamp)
  })

  test('the session start leaves the phrases to another session that is generating them', async ($, on) => {
    const w = setup(on, { files: { [`${ROOT}/state/phrases-progress`]: '{"done":3,"total":14}' } })
    w.mtimes.set(`${ROOT}/state/phrases-progress`, w.clock.now())
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: ROOT } as never)
    await settle(w)
    expect(synths(w)).toHaveLength(0)
  })

  test('voice toggles mute, announcing both', async ($, on) => {
    const w = setup(on, { files: { [`${ROOT}/phrases/metan/mute/01.wav`]: 'w', [`${ROOT}/phrases/metan/unmute/01.wav`]: 'w' } })
    expect(await run($, 'voice-notify', 'off')).toBe('音声通知: 停止しました')
    expect(w.files.has(`${ROOT}/state/mute`)).toBe(true)
    expect(await run($, 'voice-notify')).toBe('音声通知: 再開しました')
    expect(w.files.has(`${ROOT}/state/mute`)).toBe(false)
    expect(w.played.map(p => p.split('/').slice(-2, -1)[0])).toEqual(['mute', 'unmute'])
    expect(await run($, 'voice-notify', 'status')).toBe('手動ミュート: OFF\nマイク使用中の自動ミュート: 無効\n話者: 最終 めたん / 中間 ずんだもん / 話速: 1.3\nクレジット: VOICEVOX:四国めたん、VOICEVOX:ずんだもん')
    expect(await run($, 'voice-notify', 'loud')).toMatch(/^知らない引数です: loud。使い方: \/voice-notify \[on\|off\|status\]/)
  })

  test('the session start cuts a config.json full of defaults down to what was changed, once, keeping the old one', async ($, on) => {
    const old = JSON.stringify({ ...DEFAULT_CONFIG, speedScale: 1.1 })
    const w = setup(on, { config: old })
    const start = async () => {
      await $.session.start({ surface: 'terminal', isInteractive: true, cwd: ROOT } as never)
      await settle(w)
    }
    await start()
    expect(JSON.parse(w.files.get(`${ROOT}/config.json`)!)).toEqual({ speedScale: 1.1 })
    expect(w.files.get(`${ROOT}/config.json.before-0.5.1`)).toBe(old)
    expect(w.files.get(`${ROOT}/config.defaults.json`)).toBe(defaultsText())
    // Put back by hand, it is left alone.
    w.files.set(`${ROOT}/config.json`, old)
    await start()
    expect(w.files.get(`${ROOT}/config.json`)).toBe(old)
  })

  test('the session start leaves a config.json the person wrote, and a broken one, as it is', async ($, on) => {
    const own = '{ "speedScale": 1.3 }'
    const w = setup(on, { config: own })
    for (const text of [own, '{"speaker":']) {
      w.files.set(`${ROOT}/config.json`, text)
      await $.session.start({ surface: 'terminal', isInteractive: true, cwd: ROOT } as never)
      await settle(w)
      expect(w.files.get(`${ROOT}/config.json`)).toBe(text)
    }
    expect(w.files.has(`${ROOT}/config.json.before-0.5.1`)).toBe(false)
  })

  test('setup force while missing phrases are being made waits, then remakes them all', async ($, on) => {
    const jobs = phraseJobs(PHRASE_CFG, ROOT)
    const progress = `${ROOT}/state/phrases-progress`
    const w = setup(on, { files: { ...Object.fromEntries(jobs.map(j => [j.path, 'old'])), [progress]: '{"done":3,"total":14}' } })
    w.mtimes.set(progress, w.clock.now())
    expect(await run($, 'voice-notify', 'setup force')).toMatch(/終わりしだい、すべて作り直します/)
    await settle(w)
    expect(synths(w)).toHaveLength(0)
    w.files.set(progress, '{"done":14,"total":14}')
    await w.clock.advance(3000)
    await settle(w)
    expect(synths(w)).toHaveLength(14)
    expect(w.files.has(`${ROOT}/state/phrases-stamp`)).toBe(true)
  })

  test('off is in effect before it is announced', async ($, on) => {
    let muted: boolean | undefined
    const w: World = setup(on, {
      files: { [`${ROOT}/phrases/metan/mute/01.wav`]: 'w' },
      run: argv => {
        if (/mute[\\/]01\.wav$/.test(argv.at(-1) ?? '')) muted = w.files.has(`${ROOT}/state/mute`)
        return undefined
      },
    })
    await run($, 'voice-notify', 'off')
    expect(muted).toBe(true)
  })

  test('the toggle is not announced in a call', async ($, on) => {
    let inCall = true
    const w = setup(on, {
      config: { ...PHRASE_USER, mute: { whenMicInUse: true } },
      files: { [`${ROOT}/phrases/metan/mute/01.wav`]: 'w', [`${ROOT}/phrases/metan/unmute/01.wav`]: 'w' },
      run: a => (a[0] === 'reg' && inCall ? { stdout: 'HKEY_CURRENT_USER\\x\\Teams\n    LastUsedTimeStart    REG_QWORD    0x1\n    LastUsedTimeStop    REG_QWORD    0x0\n' } : undefined),
    })
    expect(await run($, 'voice-notify', 'off')).toBe('音声通知: 停止しました')
    expect(w.files.has(`${ROOT}/state/mute`)).toBe(true)
    expect(w.played).toEqual([])
    inCall = false
    await run($, 'voice-notify', 'on')
    expect(w.played).toHaveLength(1)
  })

  test('VOICE_NOTIFY_SUPPRESS=1: the toggle works, unannounced', async ($, on) => {
    const w = setup(on, { env: { VOICE_NOTIFY_SUPPRESS: '1' }, files: { [`${ROOT}/phrases/metan/mute/01.wav`]: 'w' } })
    await run($, 'voice-notify', 'off')
    expect(w.files.has(`${ROOT}/state/mute`)).toBe(true)
    expect(w.played).toEqual([])
  })

  test('setup with an unknown argument does nothing', async ($, on) => {
    const w = setup(on)
    expect(await run($, 'voice-notify', 'setup please')).toMatch(/^知らない引数です: setup please。使い方: /)
    expect(w.runs).toEqual([])
  })

  test('setup stops with the install hint when no engine is found', async ($, on) => {
    setup(on, { engine: false, os: 'linux', env: { HOME: '/home/u' } })
    const out = await run($, 'voice-notify', 'setup')
    expect(out).toMatch(/NG   VOICEVOX が見つかりません/)
    expect(out).toMatch(/enginePath/)
  })

  test('setup uses an engine already answering, starts the phrases, and removes the 0.2.0 leftovers', async ($, on) => {
    const w = setup(on, {
      files: { [`${ROOT}/state/turns/sess`]: 'x', [`${ROOT}/state/summaries/s.json`]: '{}', [`${ROOT}/bin/plugin-root.txt`]: 'C:/old' },
    })
    const out = await run($, 'voice-notify', 'setup')
    await settle(w)
    expect(out).toMatch(/OK   0\.2\.0 の残りを消しました（3 件）/)
    expect(out).toMatch(/OK   場所は不明（port 50021 で応答あり）/)
    expect(out).toMatch(/OK   すでに起動済み \(port 50021\)/)
    expect(out).toMatch(/裏で生成を始めました/)
    expect(out).toMatch(/導入しました。音声通知は、このセッションからすぐ有効です。/)
    expect(w.files.has(`${ROOT}/state/phrases-stamp`)).toBe(true)
    expect([...w.files.keys()].some(k => /state\/(turns|summaries)\/|plugin-root/.test(k))).toBe(false)
  })

  test('setup force removes every wav in the phrase folders, stale ones too', async ($, on) => {
    // force after the wording went from six to two: 03-06.wav left behind would
    // keep saying phrases that are gone.
    const stale: Record<string, string> = {}
    for (const n of ['01', '02', '03', '04', '05', '06']) stale[`${ROOT}/phrases/metan/stop/done/${n}.wav`] = 'old'
    const w = setup(on, { files: { ...stale, [`${ROOT}/phrases/metan/stop/done/.keep`]: '' } })
    await run($, 'voice-notify', 'setup force')
    await settle(w)
    const left = [...w.files.keys()].filter(k => k.startsWith(`${ROOT}/phrases/metan/stop/done/`) && k.endsWith('.wav')).sort()
    expect(left).toEqual([`${ROOT}/phrases/metan/stop/done/01.wav`, `${ROOT}/phrases/metan/stop/done/02.wav`])
    expect(w.files.get(`${ROOT}/phrases/metan/stop/done/01.wav`)).toBe('RIFF-fake-wav')
  })

  test('setup force removes the wavs of folders config.json emptied, which no job names', async ($, on) => {
    // PHRASE_USER empties task and stop.ask: phrases made before that would go
    // on playing, as playing picks from whatever wav a folder holds.
    const gone = [`${ROOT}/phrases/metan/task/01.wav`, `${ROOT}/phrases/metan/stop/ask/02.wav`, `${ROOT}/phrases/zundamon/stop/brief/ask/01.wav`]
    const w = setup(on, { files: Object.fromEntries(gone.map(p => [p, 'old'])) })
    await run($, 'voice-notify', 'setup force')
    await settle(w)
    expect(gone.filter(p => w.files.has(p))).toEqual([])
    expect(w.files.get(`${ROOT}/phrases/metan/idle/01.wav`)).toBe('RIFF-fake-wav')
  })

  test('generating says so before the first phrase, so another session does not start too', async ($, on) => {
    let atFirst: string | undefined
    const w: World = setup(on, {
      run: argv => {
        if (/^curl/.test(argv[0]!) && argv[1] !== '--version') atFirst ??= w.files.get(`${ROOT}/state/phrases-progress`) ?? ''
        return undefined
      },
    })
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: ROOT } as never)
    await settle(w)
    expect(JSON.parse(atFirst!)).toMatchObject({ done: 0, total: 14 })
  })

  test('setup force remakes every phrase; a failed run leaves no stamp', async ($, on) => {
    const old = `${ROOT}/phrases/metan/stop/done/01.wav`
    const w = setup(on, { files: { [old]: 'old' }, run: a => (a[0] === 'curl.exe' && a[1] === '-sS' ? { exitCode: 22, stderr: 'HTTP 500' } : undefined) })
    await run($, 'voice-notify', 'setup force')
    await settle(w)
    expect(synths(w)).toHaveLength(14)
    expect(w.files.has(`${ROOT}/state/phrases-stamp`)).toBe(false)
    // The old ones go on playing.
    expect(w.files.get(old)).toBe('old')
    expect(w.files.get(`${ROOT}/notify.log`)).toMatch(/WARN phrases +生成 0 件 \/ 既存流用 0 件 \/ 失敗 14 件/)
  })

  test('a setup force cut short is finished by the next session, from where it stopped', async ($, on) => {
    const jobs = phraseJobs(PHRASE_CFG, ROOT)
    const remake = jobsStamp(jobs, PHRASE_CFG)
    const w = setup(on, {
      files: { ...Object.fromEntries(jobs.map(j => [j.path, 'old'])), [`${ROOT}/state/phrases-progress`]: JSON.stringify({ done: 10, total: 14, remake, failed: 0 }) },
      now: 10_000_000,
    })
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: ROOT } as never)
    await settle(w)
    expect(synths(w)).toHaveLength(4)
    expect(w.files.get(`${ROOT}/state/phrases-stamp`)).toBe(remake)
  })

  test('a first generation cut short is finished with its stamp, so doctor does not ask for force', async ($, on) => {
    const jobs = phraseJobs(PHRASE_CFG, ROOT)
    let at: string | undefined
    const w: World = setup(on, {
      now: 10_000_000,
      run: argv => {
        if (argv[0] === 'curl.exe' && argv[1] !== '--version') at = w.files.get(`${ROOT}/state/phrases-progress`)
        return undefined
      },
    })
    await run($, 'voice-notify', 'setup')
    await settle(w)
    // What the last phrase of the first run found on record: resumable.
    expect(JSON.parse(at!)).toEqual({ done: 13, total: 14, remake: jobsStamp(jobs, PHRASE_CFG), failed: 0 })
  })

  test('doctor only reports: nothing is removed or synthesized', async ($, on) => {
    const w = setup(on, { os: 'linux', linuxPlayers: ['paplay'], env: { HOME: '/home/u' }, files: { [`${ROOT}/state/agents/a1`]: 'x' } })
    const out = await run($, 'voice-notify', 'doctor')
    expect(out).toMatch(/OK   Linux \/ 再生: paplay/)
    expect(out).toMatch(/OK   ENGINE 応答あり \(port 50021\)/)
    expect(out).toMatch(/注意 定型フレーズが足りない: 14\/14 件/)
    expect(out).toMatch(/注意 0\.2\.0 の残りがある（1 件）/)
    expect(w.files.has(`${ROOT}/state/agents/a1`)).toBe(true)
    expect(synths(w)).toHaveLength(0)
  })

  test('Windows: setup hands install.ps1 the engine it found; an engine that only answers gets no task', async ($, on) => {
    const w = setup(on, {
      env: { ProgramFiles: 'C:/P' },
      files: { 'C:/P/VOICEVOX/vv-engine/run.exe': 'x' },
      run: a => (a.includes('install') ? { stdout: 'OK スケジュールタスク\nOK ホットキー CTRL+ALT+M\n' } : undefined),
    })
    const out = await run($, 'voice-notify', 'setup')
    const ps = w.runs.find(a => a.includes('install'))!
    expect(ps.slice(7)).toEqual(['-Action', 'install', '-VHome', 'C:\\vn', '-HotKey', 'CTRL+ALT+M', '-EnginePath', 'C:\\P\\VOICEVOX\\vv-engine\\run.exe'])
    expect(out).toMatch(/   OK   スケジュールタスク\n   OK   ホットキー CTRL\+ALT\+M/)
    w.files.delete('C:/P/VOICEVOX/vv-engine/run.exe')
    await run($, 'voice-notify', 'setup')
    expect(w.runs.filter(a => a.includes('install')).at(-1)).not.toContain('-EnginePath')
  })

  test('macOS: setup writes the plist and bootstraps it; remove boots it out', async ($, on) => {
    const app = '/Applications/VOICEVOX.app/Contents/Resources/vv-engine/run'
    const w = setup(on, { os: 'macos', env: { HOME: '/Users/u' }, files: { [app]: 'x' }, run: a => (a[0] === 'id' ? { stdout: '501\n' } : undefined) })
    const out = await run($, 'voice-notify', 'setup')
    const plist = '/Users/u/Library/LaunchAgents/jp.nextscape.voice-notify.engine.plist'
    expect(w.files.get(plist)).toBe(`<string>jp.nextscape.voice-notify.engine</string><string>${app}</string><string>50021</string><string>/Applications/VOICEVOX.app/Contents/Resources/vv-engine</string>`)
    expect(w.runs).toContainEqual(['launchctl', 'bootstrap', 'gui/501', plist])
    expect(out).toMatch(/OK   launchd: /)
    expect(out).toMatch(/ホットキーは Windows だけです/)
    await run($, 'voice-notify', 'remove')
    expect(w.runs).toContainEqual(['launchctl', 'bootout', 'gui/501/jp.nextscape.voice-notify.engine'])
    expect(w.files.has(plist)).toBe(false)
  })

  test('macOS: setup force leaves the running engine alone; a new port restarts it before the phrases are made', async ($, on) => {
    const app = '/Applications/VOICEVOX.app/Contents/Resources/vv-engine/run'
    const w = setup(on, { os: 'macos', env: { HOME: '/Users/u' }, files: { [app]: 'x' }, run: a => (a[0] === 'id' ? { stdout: '501\n' } : undefined) })
    const did = (verb: string) => w.runs.findIndex(a => a[0] === 'launchctl' && a[1] === verb)
    await run($, 'voice-notify', 'setup')
    await settle(w)
    w.runs.length = 0
    await run($, 'voice-notify', 'setup force')
    await settle(w)
    expect(synths(w)).toHaveLength(14)
    expect([did('bootout'), did('bootstrap')]).toEqual([-1, -1])
    w.files.set(`${ROOT}/config.json`, JSON.stringify({ ...PHRASE_USER, enginePort: 50022 }))
    w.runs.length = 0
    await run($, 'voice-notify', 'setup force')
    await settle(w)
    expect(did('bootout')).toBeGreaterThan(-1)
    expect(did('bootstrap')).toBeGreaterThan(did('bootout'))
    expect(w.runs.findIndex(a => a[0] === 'curl')).toBeGreaterThan(did('bootstrap'))
  })

  test('Linux: setup stops an engine service that keeps failing to start', async ($, on) => {
    const w = setup(on, { os: 'linux', env: { HOME: '/home/u' }, files: { '/home/u/VOICEVOX/vv-engine/run': 'x' }, run: a => (a[2] === 'is-active' ? { exitCode: 3, stdout: 'activating\n' } : undefined) })
    await run($, 'voice-notify', 'setup')
    expect(w.runs).toContainEqual(['systemctl', '--user', 'stop', 'voice-notify-engine.service'])
  })

  test('macOS: doctor says when launchd no longer holds the job', async ($, on) => {
    const app = '/Applications/VOICEVOX.app/Contents/Resources/vv-engine/run'
    let gone = false
    setup(on, { os: 'macos', env: { HOME: '/Users/u' }, files: { [app]: 'x' }, run: a => (gone && a[1] === 'print' ? { exitCode: 113 } : undefined) })
    await run($, 'voice-notify', 'setup')
    expect(await run($, 'voice-notify', 'doctor')).toMatch(/OK   ログオン時起動（launchd）/)
    gone = true
    expect(await run($, 'voice-notify', 'doctor')).toMatch(/注意 ログオン時起動の登録が launchd に無い/)
  })

  test('a finished generation deletes the part files of a killed one, not of a running one', async ($, on) => {
    const dir = `${ROOT}/phrases/metan/stop/done`
    const w = setup(on, { files: { [`${dir}/01.wav.old.part`]: 'x', [`${dir}/01.wav.new.part`]: 'x' }, now: 10_000_000 })
    w.mtimes.set(`${dir}/01.wav.new.part`, 10_000_000)
    await run($, 'voice-notify', 'setup')
    await settle(w)
    expect([w.files.has(`${dir}/01.wav.old.part`), w.files.has(`${dir}/01.wav.new.part`)]).toEqual([false, true])
  })

  test('Linux: setup writes the unit and enables it; doctor reads it; remove disables and deletes it', async ($, on) => {
    const exe = '/home/u/VOICEVOX/vv-engine/run'
    const w = setup(on, { os: 'linux', env: { HOME: '/home/u' }, files: { [exe]: 'x' }, run: a => (a[2] === 'is-enabled' ? { stdout: 'enabled\n' } : undefined) })
    await run($, 'voice-notify', 'setup')
    const unit = '/home/u/.config/systemd/user/voice-notify-engine.service'
    expect(w.files.get(unit)).toBe(`WorkingDirectory=/home/u/VOICEVOX/vv-engine\nExecStart="${exe}" --port 50021\n`)
    expect(w.runs).toContainEqual(['systemctl', '--user', 'enable', 'voice-notify-engine.service'])
    // Not started now: the engine of step 3 holds the port.
    expect(w.runs.some(a => a[0] === 'systemctl' && (a.includes('--now') || a.includes('stop')))).toBe(false)
    const doctor = await run($, 'voice-notify', 'doctor')
    expect(doctor).toMatch(/OK   ログオン時起動（systemd）: enabled/)
    expect(doctor).not.toMatch(/ログオン時起動の内容が/)
    w.files.set(unit, 'ExecStart="/old/run"\n')
    expect(await run($, 'voice-notify', 'doctor')).toMatch(/注意 ログオン時起動の内容が/)
    await run($, 'voice-notify', 'remove')
    expect(w.runs).toContainEqual(['systemctl', '--user', 'disable', '--now', 'voice-notify-engine.service'])
    expect(w.files.has(unit)).toBe(false)
  })

  test('an engine that only answers (Docker) registers nothing on Linux', async ($, on) => {
    const w = setup(on, { os: 'linux', env: { HOME: '/home/u' } })
    expect(await run($, 'voice-notify', 'setup')).toMatch(/外部の ENGINE（Docker など）を使うので、ログオン時の起動は登録しません/)
    expect(w.runs.some(a => a[0] === 'systemctl')).toBe(false)
  })

  test('doctor reports a missing curl instead of failing', async ($, on) => {
    setup(on, { missing: ['curl.exe'] })
    expect(await run($, 'voice-notify', 'doctor')).toMatch(/NG   curl が見つからない/)
  })

  test('a Linux without systemd: setup and doctor say so instead of failing', async ($, on) => {
    const exe = '/home/u/VOICEVOX/vv-engine/run'
    setup(on, { os: 'linux', env: { HOME: '/home/u' }, files: { [exe]: 'x' }, missing: ['systemctl'] })
    expect(await run($, 'voice-notify', 'setup')).toMatch(/NG   systemctl --user enable が失敗/)
    expect(await run($, 'voice-notify', 'doctor')).toMatch(/注意 ログオン時起動（systemd）なし/)
    expect(await run($, 'voice-notify', 'remove')).toMatch(/^voice-notify を撤去します/)
  })

  test('a config.json with a value of the wrong kind: setup names the key, and nothing plays', async ($, on) => {
    const w = setup(on, { config: { ...PHRASE_USER, speech: { summaryMaxChars: '60' } } })
    expect(await run($, 'voice-notify', 'setup')).toMatch(/NG   config\.json を読めません（.*speech\.summaryMaxChars は数値にする.*）/)
    expect(w.runs.filter(a => a[0] !== 'uname')).toEqual([])
  })

  test('a broken config.json: setup says so, remove still runs', async ($, on) => {
    setup(on, { config: '{"speaker":' })
    expect(await run($, 'voice-notify', 'setup')).toMatch(/NG   config\.json を読めません/)
    expect(await run($, 'voice-notify', 'remove')).toMatch(/^voice-notify を撤去します（ホームは残します）/)
  })
})
