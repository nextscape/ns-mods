import { describe, expect, test } from 'claude-code/testing'

import { asksOf, claim, isAgreement, isRouted, noticeOf, optionsOf, picked, plan } from '../hooks/request'
import type { TurnSignals } from '../types'

// The same cases as effort-router's tests/route.test.ts, for the functions
// hooks/request.ts copies from it: change both together.

const ANSWER = [
  '変更点は次のとおりです。',
  '1. split.ts の修正',
  '2. テストの追加',
  '',
  '次のステップを選んでください。',
  '1. **案2で実装を進める**（3ファイル変更）',
  '2. 設計を見直す',
  '3. `git commit` して終了',
].join('\n')

const signals = (options = optionsOf(ANSWER), asks = true): TurnSignals => ({
  level: 'xhigh',
  judged: 'xhigh',
  steps: 5,
  tools: 8,
  toolErrors: 0,
  durationMs: 60_000,
  request: '設計して',
  answerTail: '…選んでください。',
  options,
  asks,
})

describe('request', () => {
  test('routed: Opus, Sonnet and Haiku from 5.5, Fable and Mythos from 5.1', () => {
    const routed = [
      'claude-opus-5-5',
      'claude-opus-5-5[1m]',
      'anthropic.claude-opus-5-5',
      'claude-opus-6',
      'claude-opus-6-1',
      'claude-sonnet-5-5',
      'claude-haiku-5-5',
      'claude-haiku-6',
      'claude-fable-5-1',
      'claude-mythos-5-1',
      'claude-fable-6',
    ]
    const notRouted = [
      'claude-opus-5',
      'claude-opus-4-8',
      'claude-sonnet-5',
      'claude-sonnet-4-5-20250929',
      'claude-fable-5',
      'claude-haiku-4-5',
      'claude-haiku-4-5-20251001',
      'claude-haiku-5',
      'gpt-6',
    ]
    expect(routed.filter(model => !isRouted(model))).toEqual([])
    expect(notRouted.filter(isRouted)).toEqual([])
    // A minor of two digits is a number, not a fraction: 4.15 is below 5.5.
    expect(['claude-sonnet-4-15', 'claude-opus-4-10', 'claude-fable-4-12', 'claude-fable-5-0'].filter(isRouted)).toEqual([])
    expect(['claude-opus-5-10', 'claude-fable-5-10', 'us.anthropic.claude-opus-5-5-v1:0'].filter(model => !isRouted(model))).toEqual([])
  })

  test('a prompt that is not the person\'s request is told by its origin', () => {
    expect(noticeOf('<task-notification> <task-id>a1</task-id>', { kind: 'task-notification' })).toBe('task notice')
    expect(noticeOf('<agent-message from="a1">\n[Subagent hand-back] …', { kind: 'peer' })).toBe('agent message')
    expect(noticeOf('レビュー結果です', { kind: 'peer-send-message' })).toBe('agent message')
    expect(noticeOf('The voice plugin sent a message:\nhi', { kind: 'plugin', name: 'voice' })).toBe('plugin message')
    expect(noticeOf('Your claude.ai usage limit has reset. Continue the task.', { kind: 'auto-continuation' })).toBe('continuation')
    expect(noticeOf('進捗です', { kind: 'projects-relay' })).toBe('relayed message')
    expect(noticeOf('観察結果です', { kind: 'observer' })).toBe('relayed message')
    expect(noticeOf('活動の要約', { kind: 'observer-activity' })).toBe('relayed message')
  })

  test('the person\'s own prompt is a request, whatever it starts with', () => {
    const own = ['composer', 'bridge', 'sdk', 'scheduled-trigger', 'slack-ping', 'channel', 'coordinator']
    expect(own.filter(kind => noticeOf('<task-notification> が届かない原因を調べて', { kind }) !== null)).toEqual([])
    expect(noticeOf('リポジトリ全体を監査して', { kind: 'plugin', name: 'voice-input', asUser: true })).toBe(null)
    expect(noticeOf('リポジトリ全体を監査して', { kind: 'some-future-kind' })).toBe(null)
  })

  test('a prompt of unknown origin is told by the frame it starts with', () => {
    expect(noticeOf('<task-notification> <task-id>a1</task-id>')).toBe('task notice')
    expect(noticeOf('  <agent-message from="a1">\nreport')).toBe('agent message')
    expect(noticeOf('Another Claude session sent a message:\n<agent-message from="a1">\nreport')).toBe('agent message')
    expect(noticeOf('The voice-notify plugin sent a message:\nhi', { kind: 'unclassified' })).toBe('plugin message')
    expect(noticeOf('この通知は何？')).toBe(null)
    expect(noticeOf('<agent-messages> とは何？')).toBe(null)
    expect(noticeOf('次の文を訳して: The voice plugin sent a message:')).toBe(null)
  })

  test('a turn finds its prompt\'s origin among those submitted', () => {
    const composer = { kind: 'composer' }
    const peer = { kind: 'peer' }
    const plugin = { kind: 'plugin', name: 'voice' }
    const originOf = (text: string, submitted: Array<{ text: string; origin: { kind: string } }>) => claim(text, submitted).origin
    expect(originOf('hi', [{ text: 'hi', origin: composer }])).toBe(composer)
    // A plugin's prompt starts its turn under the plugin's frame.
    expect(originOf('The voice plugin sent a message:\nhi there', [{ text: 'hi there', origin: plugin }])).toBe(plugin)
    // The latest wins; one delivered into a running turn matches nothing.
    expect(originOf('OK', [{ text: 'OK', origin: peer }, { text: 'OK', origin: composer }])).toBe(composer)
    expect(originOf('調べて', [{ text: 'report', origin: peer }])).toBeUndefined()
    // Only a whole line after a frame counts, not any ending.
    expect(originOf('はい', [{ text: 'い', origin: peer }])).toBeUndefined()
    expect(originOf('調べて', [{ text: '', origin: peer }])).toBeUndefined()
    expect(originOf('調べて', [])).toBeUndefined()
  })

  test('the prompts submitted after the one a turn starts with wait for their own turns', () => {
    const delivered = { text: 'report', origin: { kind: 'peer' } }
    const first = { text: '<task-notification> a1', origin: { kind: 'task-notification' } }
    const second = { text: 'Continue the task.', origin: { kind: 'auto-continuation' } }
    // The one before it was delivered into the turn before: gone with it.
    expect(claim(first.text, [delivered, first, second]).rest).toEqual([second])
    expect(claim(second.text, [second])).toEqual({ origin: second.origin, rest: [] })
    // A turn whose prompt is not among them takes none of them.
    expect(claim('調べて', [first, second])).toEqual({ origin: undefined, rest: [first, second] })
  })

  test('a prompt still on its way in is the one the turn starts with, whatever became of its text', () => {
    const waiting = { text: 'Continue the task.', origin: { kind: 'auto-continuation' } }
    const entering = { text: '調べて', origin: { kind: 'composer' }, isEntering: true }
    // The hooks beneath rewrote it, so its text matches nothing.
    expect(claim('[ctx] 調べて', [waiting, entering])).toEqual({ origin: entering.origin, rest: [] })
    // A prompt whose text is the turn's comes first.
    expect(claim(waiting.text, [waiting, entering])).toEqual({ origin: waiting.origin, rest: [entering] })
    // Two on their way in: no telling which.
    expect(claim('[ctx] 調べて', [entering, { ...entering }]).origin).toBeUndefined()
  })

  test('options come from the last numbered run, cleaned of markdown', () => {
    expect(optionsOf(ANSWER)).toEqual([
      { key: '1', text: '案2で実装を進める（3ファイル変更）' },
      { key: '2', text: '設計を見直す' },
      { key: '3', text: 'git commit して終了' },
    ])
  })

  test('options are read from lettered, circled, full-width and table forms', () => {
    expect(optionsOf('A) 残す\nB) 消す').map(one => one.key)).toEqual(['a', 'b'])
    expect(optionsOf('① 残す\n② 消す').map(one => one.key)).toEqual(['1', '2'])
    expect(optionsOf('１．残す\n２．消す').map(one => one.text)).toEqual(['残す', '消す'])
    expect(optionsOf('| # | 案 |\n|---|---|\n| 1 | 残す |\n| 2 | 消す |')).toEqual([
      { key: '1', text: '残す' },
      { key: '2', text: '消す' },
    ])
    expect(optionsOf('1.5倍に増えました')).toEqual([])
  })

  test('prose lines that only look lettered or numbered are not options', () => {
    expect(optionsOf('テストを先に流します。\ne.g. run npm test first\n以上で完了です。')).toEqual([])
    expect(optionsOf('出力先は次のとおりです。\nC:\\Users\\me\\out.txt\n完了しました。')).toEqual([])
    expect(optionsOf('Q: なぜ遅いのか\nA: キャッシュが効いていないためです。\n修正しました。')).toEqual([])
    // One line is nothing to choose between.
    expect(optionsOf('1. 残す')).toEqual([])
    // A run goes on in order; a line out of order neither joins nor replaces it.
    expect(optionsOf('1. 残す\n2. 消す\ne.g. 消すと元に戻せません\nA: 補足です')).toEqual([
      { key: '1', text: '残す' },
      { key: '2', text: '消す' },
    ])
    expect(optionsOf('01. 残す\n02. 消す').map(one => one.key)).toEqual(['1', '2'])
  })

  test('options survive CRLF; numbered lines inside a code block are not options', () => {
    expect(optionsOf('どちらにしますか。\r\n1. 残す\r\n2. 消す\r\n')).toEqual([
      { key: '1', text: '残す' },
      { key: '2', text: '消す' },
    ])
    expect(optionsOf('1. 残す\n2. 消す\n\n```text\n1. 手順の一行目\n2. 手順の二行目\n```')).toEqual([
      { key: '1', text: '残す' },
      { key: '2', text: '消す' },
    ])
  })

  test('a reply picks offered options however it is phrased', () => {
    const options = optionsOf(ANSWER)
    expect(picked('2', options)?.map(one => one.key)).toEqual(['2'])
    expect(picked('３で', options)?.map(one => one.key)).toEqual(['3'])
    expect(picked('2番でお願いします。', options)?.map(one => one.key)).toEqual(['2'])
    expect(picked('1と3', options)?.map(one => one.key)).toEqual(['1', '3'])
    expect(picked('案1で進めて', options)?.map(one => one.key)).toEqual(['1'])
    expect(picked('②', options)?.map(one => one.key)).toEqual(['2'])
  })

  test('anything else, or a key not offered, is not a pick', () => {
    const options = optionsOf(ANSWER)
    expect(picked('4', options)).toBe(null)
    expect(picked('OK', options)).toBe(null)
    expect(picked('2で、テストも追加して', options)).toBe(null)
    expect(picked('2', [])).toBe(null)
    // May as well decline it.
    expect(picked('2はいいです', options)).toBe(null)
    expect(picked('2でいいです', options)?.map(one => one.key)).toEqual(['2'])
  })

  test('an answer asks when it offers options or ends with a question', () => {
    expect(asksOf('…どちらで進めますか', [])).toBe(true)
    expect(asksOf('…コミットしますか？', [])).toBe(true)
    expect(asksOf('…修正しました。', [])).toBe(false)
    expect(asksOf('…修正しました。', optionsOf(ANSWER))).toBe(true)
  })

  test('agreement is told from a short prompt naming its own work or declining', () => {
    const agreeing = ['OK', 'ＯＫ', 'はい', 'はい、進めてください', 'それでお願いします。', '続けて', 'よろしくお願いします', 'いいね', 'Go ahead', 'LGTM!']
    const other = ['いいえ', 'やめて', 'もういい', 'リポジトリ全体を監査して', '落ちる原因を調べて', 'OK、コミットして', '2で、テストも追加して', '5', '?']
    expect(agreeing.filter(text => !isAgreement(text))).toEqual([])
    expect(other.filter(isAgreement)).toEqual([])
  })

  test('plan: a pick, a reply to a question, a bare agreement, a request', () => {
    expect(plan('3', signals())).toMatchObject({ kind: 'judge', why: 'choice' })
    expect(plan('はい', signals([], true))).toEqual({ kind: 'judge', why: 'reply', selected: [] })
    expect(plan('OK', signals())).toEqual({ kind: 'judge', why: 'reply', selected: [] })
    expect(plan('続けて', signals([], false))).toEqual({ kind: 'keep' })
    expect(plan('続けて', null)).toEqual({ kind: 'keep' })
    expect(plan('リポジトリ全体を監査して', signals([], false))).toEqual({ kind: 'judge', why: 'auto', selected: [] })
    expect(plan('リポジトリ全体を監査して', null)).toEqual({ kind: 'judge', why: 'auto', selected: [] })
    expect(plan('いや、やめて', signals([], true))).toEqual({ kind: 'judge', why: 'auto', selected: [] })
    expect(plan('2で、テストも追加して', signals())).toEqual({ kind: 'judge', why: 'auto', selected: [] })
    expect(plan('この関数の命名だけ確認したいのですが問題ないでしょうか', signals())).toEqual({
      kind: 'judge',
      why: 'auto',
      selected: [],
    })
  })
})
