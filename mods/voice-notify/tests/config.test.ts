import { describe, expect, test } from 'claude-code/testing'

import { DEFAULT_CONFIG, configErrors, defaultsText, isCopyOfDefaults, mergeConfig, parseConfig, resolveConfig, voiceHome, withoutDefaults } from '../hooks/config'

const structuredCopy = (v: unknown): any => JSON.parse(JSON.stringify(v))

describe('config', () => {
  test('parseConfig refuses anything but an object, and reads past a BOM', () => {
    expect(() => parseConfig('null')).toThrow(/オブジェクト/)
    expect(() => parseConfig('[]')).toThrow(/オブジェクト/)
    expect(() => parseConfig('"x"')).toThrow(/オブジェクト/)
    expect(parseConfig('\uFEFF{"speaker":"metan"}')).toEqual({ speaker: 'metan' })
  })

  test('mergeConfig: objects merge key by key; arrays and values from the user win; unknown user keys stay', () => {
    const defaults = { speaker: 'metan', speech: { summarize: true, readings: { FIX: 'フィックス' }, summaryPrompt: ['a', 'b'] }, playback: { leadSilenceMs: 600 } }
    const user = { speech: { summarize: false, summaryPrompt: ['c'] }, extra: 1 }
    expect(mergeConfig(defaults, user)).toEqual({
      speaker: 'metan',
      speech: { summarize: false, readings: { FIX: 'フィックス' }, summaryPrompt: ['c'] },
      playback: { leadSilenceMs: 600 },
      extra: 1,
    })
    // null is no "delete": it is the user's value, as any other.
    expect(mergeConfig({ a: { b: 1 } }, { a: null })).toEqual({ a: null })
  })

  test('resolveConfig: an empty config.json runs at the defaults; what it sets wins', () => {
    expect(resolveConfig({})).toEqual(DEFAULT_CONFIG)
    const cfg = resolveConfig({ speedScale: 1.1, speech: { summarize: false } })
    expect(cfg.speedScale).toBe(1.1)
    expect(cfg.speech.summarize).toBe(false)
    expect(cfg.speech.summaryMaxChars).toBe(DEFAULT_CONFIG.speech.summaryMaxChars)
  })

  test('configErrors: each key keeps its default kind; the voices name defined speakers', () => {
    expect(configErrors(mergeConfig(DEFAULT_CONFIG, {}))).toEqual([])
    const errors = configErrors(mergeConfig(DEFAULT_CONFIG, {
      speedScale: '1.2',
      speech: { summaryPrompt: 'one line', summarize: 'yes' },
      mute: null,
      enginePath: 5,
      speakers: { tsumugi: { label: 'x' } },
      speaker: 'sora',
    }))
    expect(errors).toEqual([
      'speedScale は数値にする',
      'speech.summarize は true か false にする',
      'speech.summaryPrompt は配列にする',
      'mute はオブジェクトにする',
      'enginePath は文字列にする',
      'speakers.tsumugi.id は数値にする',
      'speaker の「sora」が speakers に無い',
    ])
    expect(() => resolveConfig({ speedScale: '1.2' })).toThrow(/speedScale は数値にする/)
  })

  test('configErrors: a number out of its range', () => {
    const errors = (user: Record<string, unknown>) => configErrors(mergeConfig(DEFAULT_CONFIG, user))
    expect(errors({ speedScale: 0, enginePort: 70000, volumeScale: -1, playback: { leadSilenceMs: -5 }, speech: { summaryTimeoutSec: 0 } })).toEqual([
      'speedScale は0より大きい数値にする',
      'volumeScale は0以上の数値にする',
      'enginePort は1〜65535の整数にする',
      'playback.leadSilenceMs は0以上の数値にする',
      'speech.summaryTimeoutSec は0より大きい数値にする',
    ])
    expect(errors({ volumeScale: 0, enginePort: 50121, playback: { leadSilenceMs: 0 }, subagent: { debounceSeconds: 0 } })).toEqual([])
    expect(errors({ enginePort: 50021.5 })).toHaveLength(1)
  })

  test('withoutDefaults keeps only what was changed, and runs the same', () => {
    const user = structuredCopy(DEFAULT_CONFIG)
    expect(isCopyOfDefaults(user)).toBe(true)
    expect(withoutDefaults(user)).toEqual({})
    Object.assign(user, { speedScale: 1.1, debugPayload: false })
    user.phrases.task = []
    user.phrases.stop.done = ['できました。']
    user.speech.readings.Orca = 'オルカ'
    user.speakers.tsumugi = { id: 8 }
    const slim = withoutDefaults(user)
    expect(slim).toEqual({
      speedScale: 1.1,
      debugPayload: false,
      phrases: { task: [], stop: { done: ['できました。'] } },
      speech: { readings: { Orca: 'オルカ' } },
      speakers: { tsumugi: { id: 8 } },
    })
    expect(JSON.stringify(resolveConfig(slim).speech)).toBe(JSON.stringify(resolveConfig(user).speech))
    expect(resolveConfig(slim)).toEqual(resolveConfig(user))
    expect(isCopyOfDefaults(slim)).toBe(false)
  })

  test('defaultsText lists every default', () => {
    expect(JSON.parse(defaultsText())).toMatchObject(DEFAULT_CONFIG as unknown as Record<string, unknown>)
  })

  test('configErrors: phrases may be reshaped freely (an empty array silences a folder of folders)', () => {
    expect(configErrors(mergeConfig(DEFAULT_CONFIG, { phrases: { stop: [] } }))).toEqual([])
  })

  test('voiceHome: VOICE_NOTIFY_HOME, else the user folder', () => {
    expect(voiceHome('D:\\v\\', undefined, undefined)).toBe('D:/v')
    expect(voiceHome(undefined, 'C:\\Users\\u', undefined)).toBe('C:/Users/u/.claude/voice-notify')
    expect(voiceHome(undefined, undefined, '/home/u')).toBe('/home/u/.claude/voice-notify')
    expect(voiceHome(undefined, undefined, undefined)).toBeNull()
  })
})
