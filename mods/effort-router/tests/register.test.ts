import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, PromptOrigin } from 'claude-code'

import { LABELS } from '../hooks/route'

const label = (level: string) => LABELS.find(one => one === level)

// The visible text each coming model request answers with, in turn.
const replies: string[] = []

// The engine beneath the plugin: the classifier's completion answers from
// `answers` in turn (an Error is a call that timed out), the model request records the effort it was sent with
// and answers from `replies`, and the turn's own events and the status line
// simply complete. `submit` stands for the hooks beneath the plugin and the
// engine's own entry of a prompt: by default it enters as submitted.
type Submit = (e: { text: string; origin: PromptOrigin }) => Promise<{ text: string; origin?: PromptOrigin } | { drop: string }>

function world(on: On, answers: Array<string | undefined | Error>, submit: Submit = async e => ({ text: e.text, origin: e.origin })) {
  mock.store(on)
  mock.clock(on)
  const seen = {
    sent: [] as Array<string | number | undefined>,
    inputs: [] as string[],
    timeouts: [] as Array<number | undefined>,
    status: [] as Array<string | undefined>,
  }
  on('model.complete', async ($, e) => {
    seen.inputs.push(e.prompt)
    seen.timeouts.push(e.timeoutMs)
    const answer = answers.shift()
    const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
    if (answer instanceof Error) return { value: { isAnswered: false, reason: 'aborted', usage } } as never
    return { value: { isAnswered: true, text: answer ?? '', usage } } as never
  })
  on('prompt.submit', async ($, e) => submit(e))
  on('turn.start', async ($, e) => ({ turnId: e.turnId }))
  on('turn.step', async function* ($, e) {
    seen.sent.push(e.effort)
    return { turnId: e.turnId, index: e.index, answer: replies.shift() ?? '', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  on('turn.complete', async ($, e) => ({ text: e.answer }))
  on('classic.PostModelSwitch', async () => ({}) as never)
  on('ui.status', async ($, e) => {
    seen.status.push(e.text)
    return { value: undefined }
  })
  return seen
}

let ids = 0
// One turn of `steps` model requests answering `texts` in turn; `between`
// runs after the request at each index (tool calls arriving mid-turn).
// With `origin`, the prompt is first submitted from there, as the engine
// does before the turn starts; `submitted` is its text when the turn starts
// under a frame ("The <name> plugin sent a message:").
async function turn(
  $: Engine,
  text: string,
  opts: {
    agentId?: string
    effort?: 'low' | 'medium' | 'high' | 'xhigh' | undefined
    answer?: string
    texts?: string[]
    model?: string
    steps?: number
    between?: (index: number) => Promise<unknown>
    origin?: PromptOrigin
    submitted?: string
  } = {},
) {
  const turnId = `t${++ids}`
  replies.splice(0, replies.length, ...(opts.texts ?? []))
  if (opts.origin) await $.prompt.submit({ text: opts.submitted ?? text, wait: false, origin: opts.origin })
  await $.turn.start({ text, turnId })
  for (let index = 0; index < (opts.steps ?? 1); index++) {
    const stream = $.turn.step({
      turnId,
      index,
      model: opts.model ?? 'claude-opus-5-5',
      effort: 'effort' in opts ? opts.effort : 'xhigh',
      messageCount: 1,
      ...(opts.agentId ? { agentId: opts.agentId } : {}),
    })
    for await (const _ of stream) void _
    await stream.result
    await opts.between?.(index)
  }
  await $.turn.complete({
    turnId,
    answer: opts.answer ?? '',
    durationMs: 1000,
    isAborted: false,
    reason: 'answer',
  })
}

const run = ($: Engine, args: string) =>
  $.command.run({
    command: 'effort-router',
    args,
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })

// The person typing /effort <args>.
const effort = ($: Engine, args: string) =>
  $.command.run({
    command: 'effort',
    args,
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })

const LONG = 'この関数の命名だけ確認したいのですが問題ないでしょうか'
const NOTICE = '<task-notification> <task-id>a1</task-id> <status>completed</status> </task-notification>'
// A subagent's final report as a turn starts with it: long, and reading like
// an audit, which the classifier would judge xhigh.
const REPORT = [
  '<agent-message from="a1b2c3">',
  '[Subagent hand-back] The text below is the final report of a subagent this session delegated to. The report follows:',
  '  ## 結論',
  '  リポジトリ全体を監査し、差分をレビューしました。並行処理に競合の恐れがある箇所が3つあります。',
  '</agent-message>',
].join('\n')
const fill = (n: number, level: string) => Array<string>(n).fill(level)

describe('effort-router', () => {
  test('a fresh simple prompt runs at medium', async ($, on) => {
    const { sent } = world(on, [label('medium')])
    await turn($, LONG)
    expect(sent).toEqual(['medium'])
  })

  test('a fresh complex prompt runs at xhigh', async ($, on) => {
    const { sent } = world(on, [label('xhigh')])
    await turn($, LONG)
    expect(sent).toEqual(['xhigh'])
  })

  test('the next judgment reads the previous turn as signals and excerpts', async ($, on) => {
    const seen = world(on, [label('xhigh'), label('xhigh')])
    await turn($, LONG, { answer: '原因は CSS でした。どちらの案で進めますか？' })
    await turn($, '案2の方向で、さっきの設計どおりに実装を進めてください')
    expect(seen.inputs[0]).not.toContain('[prev] effort=')
    expect(seen.inputs[1]).toContain('[prev] effort=xhigh steps=1')
    expect(seen.inputs[1]).toContain('[prev_answer_tail] 原因は CSS でした。どちらの案で進めますか？')
    expect(seen.inputs[1]).toContain('[request chars=')
  })

  test('a lower judgment drops at once; a higher one rises at once', async ($, on) => {
    const { sent } = world(on, [label('xhigh'), label('low'), label('xhigh')])
    await turn($, LONG)
    await turn($, LONG)
    await turn($, LONG)
    expect(sent).toEqual(['xhigh', 'low', 'xhigh'])
  })

  test('a turn past 10 requests goes up one level, once', async ($, on) => {
    const seen = world(on, [label('low')])
    await turn($, LONG, { steps: 25 })
    expect(seen.sent).toEqual([...Array(10).fill('low'), ...Array(15).fill('medium')])
    expect(seen.status).toEqual(['low', 'low → medium (raised after 10 requests)'])
    const { text } = await run($, 'log')
    expect(text).toContain('-> medium (judged low)\tauto raised 1\t25 steps')
  })

  test('a turn with two tool errors goes up one level', async ($, on) => {
    const seen = world(on, [label('medium')])
    on('tool.call', async () => ({ result: { stdout: '', stderr: 'boom', interrupted: false }, isError: true }))
    await turn($, LONG, {
      steps: 4,
      between: async index => {
        if (index < 2) await $.tool.call({ tool: 'Bash', command: 'false' })
      },
    })
    expect(seen.sent).toEqual(['medium', 'medium', 'high', 'high'])
    expect(seen.status.at(-1)).toBe('medium → high (raised after 2 tool errors)')
  })

  test('xhigh has nowhere to go', async ($, on) => {
    const seen = world(on, [label('xhigh')])
    await turn($, LONG, { steps: 15 })
    expect(seen.sent).toEqual(Array(15).fill('xhigh'))
    expect(seen.status).toEqual(['xhigh'])
  })

  test('a task notice keeps the previous level without classifying', async ($, on) => {
    const seen = world(on, [label('high')])
    await turn($, LONG)
    await turn($, '<task-notification> <task-id>a1</task-id> <status>completed</status> </task-notification>')
    expect(seen.inputs.length).toBe(1)
    expect(seen.sent).toEqual(['high', 'high'])
    expect(seen.status.at(-1)).toBe('high (task notice, kept)')
  })

  test('a subagent report keeps the level before it without classifying', async ($, on) => {
    const seen = world(on, [label('medium'), label('xhigh')])
    await turn($, LONG)
    await turn($, REPORT, { origin: { kind: 'peer' } })
    expect(seen.inputs.length).toBe(1)
    expect(seen.sent).toEqual(['medium', 'medium'])
    expect(seen.status.at(-1)).toBe('medium (agent message, kept)')
    const { text } = await run($, 'log')
    expect(text).toContain('medium -> medium\tnotice agent message')
  })

  test('a subagent report is told by its frame when its origin is not known', async ($, on) => {
    const seen = world(on, [label('medium'), label('xhigh')])
    await turn($, LONG)
    await turn($, REPORT)
    expect(seen.inputs.length).toBe(1)
    expect(seen.sent).toEqual(['medium', 'medium'])
  })

  test("a plugin message keeps the level; one sent as the person's words is judged", async ($, on) => {
    const seen = world(on, [label('medium'), label('xhigh')])
    await turn($, LONG)
    await turn($, 'The voice-notify plugin sent a message:\nリポジトリ全体を監査して', {
      origin: { kind: 'plugin', name: 'voice-notify' },
      submitted: 'リポジトリ全体を監査して',
    })
    expect(seen.inputs.length).toBe(1)
    expect(seen.status.at(-1)).toBe('medium (plugin message, kept)')
    await turn($, 'リポジトリ全体を監査して', { origin: { kind: 'plugin', name: 'voice-input', asUser: true } })
    expect(seen.inputs.length).toBe(2)
    expect(seen.sent).toEqual(['medium', 'medium', 'xhigh'])
  })

  test('a continuation after the usage limit resets keeps the level', async ($, on) => {
    const seen = world(on, [label('high'), label('low')])
    await turn($, LONG)
    await turn($, 'Your claude.ai usage limit has reset. Continue the task you were working on.', {
      origin: { kind: 'auto-continuation' },
    })
    expect(seen.inputs.length).toBe(1)
    expect(seen.sent).toEqual(['high', 'high'])
    expect(seen.status.at(-1)).toBe('high (continuation, kept)')
  })

  test('a continuation with no text keeps the level, and the request it continues', async ($, on) => {
    const seen = world(on, [label('low'), label('high')])
    await turn($, LONG)
    await turn($, '')
    expect(seen.sent).toEqual(['low', 'low'])
    expect(seen.status.at(-1)).toBe('low (continuation, kept)')
    await turn($, LONG)
    expect(seen.inputs.length).toBe(2)
    expect(seen.inputs[1]).toContain(`[prev_request] ${LONG}`)
  })

  test("the person's own prompt is judged, whatever it starts with", async ($, on) => {
    const seen = world(on, [label('medium'), label('high')])
    await turn($, LONG)
    await turn($, '<task-notification> が届かない原因を調べてください', { origin: { kind: 'composer' } })
    expect(seen.inputs.length).toBe(2)
    expect(seen.sent).toEqual(['medium', 'high'])
  })

  test('a delivery into a running turn does not mark the next prompt', async ($, on) => {
    const seen = world(on, [label('medium'), label('high')])
    await turn($, LONG, {
      between: () => $.prompt.submit({ text: REPORT, wait: false, origin: { kind: 'peer' }, turnId: 'running' }),
    })
    await turn($, LONG)
    expect(seen.inputs.length).toBe(2)
    expect(seen.sent).toEqual(['medium', 'high'])
  })

  test('each prompt waiting behind a running turn keeps its origin for the turn it starts', async ($, on) => {
    const seen = world(on, [label('high'), label('low')])
    const resume = 'Your claude.ai usage limit has reset. Continue the task you were working on.'
    await turn($, LONG, {
      between: async () => {
        await $.prompt.submit({ text: NOTICE, wait: false, origin: { kind: 'task-notification' }, turnId: 'running' })
        await $.prompt.submit({ text: resume, wait: false, origin: { kind: 'auto-continuation' }, turnId: 'running' })
      },
    })
    await turn($, NOTICE)
    await turn($, resume)
    expect(seen.inputs.length).toBe(1)
    expect(seen.sent).toEqual(['high', 'high', 'high'])
    expect(seen.status.at(-1)).toBe('high (continuation, kept)')
  })

  test('a waiting prompt the hooks beneath rewrote keeps its origin', async ($, on) => {
    const seen = world(on, [label('high'), label('low')], async e => ({ text: `[ctx] ${e.text}`, origin: e.origin }))
    await turn($, LONG, {
      between: () => $.prompt.submit({ text: 'Continue the task.', wait: false, origin: { kind: 'auto-continuation' }, turnId: 'running' }),
    })
    await turn($, '[ctx] Continue the task.')
    expect(seen.inputs.length).toBe(1)
    expect(seen.status.at(-1)).toBe('high (continuation, kept)')
  })

  test('a prompt submitted while idle keeps its origin though the hooks beneath rewrote it', async ($, on) => {
    // Idle: the turn starts within the submission, with the text as rewritten.
    const seen = world(on, [label('high'), label('low')], async e => {
      const text = `[ctx] ${e.text}`
      await $.turn.start({ text, turnId: 'idle-1' })
      return { text, origin: e.origin }
    })
    await turn($, LONG)
    await $.prompt.submit({ text: 'Continue the task.', wait: false, origin: { kind: 'auto-continuation' } })
    expect(seen.inputs.length).toBe(1)
    expect(seen.status.at(-1)).toBe('high (continuation, kept)')
  })

  test('a prompt that was dropped marks no later turn', async ($, on) => {
    const seen = world(on, [label('medium'), label('high')], async () => ({ drop: 'refused' }))
    await turn($, LONG, {
      between: () => $.prompt.submit({ text: '進捗を教えて', wait: false, origin: { kind: 'peer' }, turnId: 'running' }),
    })
    await turn($, '進捗を教えて')
    expect(seen.inputs.length).toBe(2)
    expect(seen.sent).toEqual(['medium', 'high'])
  })

  test('a turn stopped before its first request leaves the level before it to carry on', async ($, on) => {
    const seen = world(on, [label('high'), label('low')])
    await turn($, LONG)
    await turn($, LONG, { steps: 0 })
    await turn($, '続けて')
    expect(seen.sent).toEqual(['high', 'high'])
    expect(seen.status.at(-1)).toBe('high (short prompt, kept)')
  })

  test('a notice carries the judged level, not the one raised mid-turn', async ($, on) => {
    const seen = world(on, [label('low')])
    await turn($, LONG, { steps: 12 })
    await turn($, NOTICE, { steps: 12 })
    await turn($, NOTICE)
    expect(seen.sent).toEqual([...fill(10, 'low'), 'medium', 'medium', ...fill(10, 'low'), 'medium', 'medium', 'low'])
    expect(seen.status.at(-1)).toBe('low (task notice, kept)')
  })

  test('a short prompt or a failed judgment after a raised turn carries the judged level', async ($, on) => {
    const seen = world(on, [label('low'), new Error('api down')])
    await turn($, LONG, { steps: 11 })
    await turn($, '続けて')
    await turn($, LONG)
    expect(seen.sent).toEqual([...fill(10, 'low'), 'medium', 'low', 'low'])
    expect(seen.status.at(-1)).toBe('low (error, kept)')
  })

  test('another model keeps its own effort, and is not judged once seen', async ($, on) => {
    const seen = world(on, [label('low')])
    await turn($, LONG, { model: 'claude-opus-5' })
    await turn($, LONG, { model: 'claude-opus-5' })
    expect(seen.sent).toEqual(['xhigh', 'xhigh'])
    expect(seen.inputs.length).toBe(1)
  })

  test('/effort between turns shows at once and runs the next turn as set, then routing resumes', async ($, on) => {
    const seen = world(on, [label('medium'), label('low')])
    on('command.run', { command: 'effort' }, async () => ({ text: '' }))
    await turn($, LONG)
    await effort($, 'high')
    expect(seen.status.at(-1)).toBe('high (set by /effort)')
    await turn($, LONG, { effort: 'high' })
    await turn($, LONG, { effort: 'high' })
    expect(seen.sent).toEqual(['medium', 'high', 'low'])
    expect(seen.inputs.length).toBe(2)
    expect(seen.status.at(-1)).toBe('low')
    const { text } = await run($, 'log')
    expect(text).toContain('medium -> high\tmanual')
  })

  test("/effort between turns runs a notice as set and still holds for the person's next prompt", async ($, on) => {
    const seen = world(on, [label('medium'), label('low')])
    on('command.run', { command: 'effort' }, async () => ({ text: '' }))
    await turn($, LONG)
    await effort($, 'high')
    await turn($, NOTICE, { effort: 'high' })
    await turn($, LONG, { effort: 'high' })
    await turn($, LONG, { effort: 'high' })
    expect(seen.sent).toEqual(['medium', 'high', 'high', 'low'])
    expect(seen.inputs.length).toBe(2)
  })

  test('/effort from the slider shows the effort once a request carries it', async ($, on) => {
    const seen = world(on, [label('high')])
    on('command.run', { command: 'effort' }, async () => ({ text: '' }))
    await turn($, LONG)
    await effort($, '')
    expect(seen.status.at(-1)).toBe('changed (set by /effort)')
    await turn($, LONG, { effort: 'medium' })
    expect(seen.sent).toEqual(['high', 'medium'])
    expect(seen.status.at(-1)).toBe('medium (set by /effort)')
  })

  test('/effort mid-turn runs the rest of the turn as set, unraised', async ($, on) => {
    const seen = world(on, [label('medium')])
    on('command.run', { command: 'effort' }, async () => ({ text: '' }))
    await turn($, LONG, {
      steps: 14,
      between: async index => {
        if (index === 0) await effort($, 'xhigh')
      },
    })
    expect(seen.sent).toEqual(['medium', ...Array(13).fill('xhigh')])
    expect(seen.status).toEqual(['medium', 'xhigh (set by /effort)'])
  })

  test('a short prompt inherits the previous level without classifying', async ($, on) => {
    const seen = world(on, [label('high')])
    await turn($, LONG)
    await turn($, '続けて')
    expect(seen.inputs.length).toBe(1)
    expect(seen.sent).toEqual(['high', 'high'])
  })

  test('a short prompt naming its own work is judged', async ($, on) => {
    const seen = world(on, [label('low'), label('xhigh')])
    await turn($, LONG, { answer: '直しました。' })
    await turn($, 'リポジトリ全体を監査して')
    expect(seen.inputs.length).toBe(2)
    expect(seen.inputs[1]!.split('\n').pop()).toBe('[request chars=12] リポジトリ全体を監査して')
    expect(seen.sent).toEqual(['low', 'xhigh'])
  })

  test('a short agreement beside offered options is read as the proposed work', async ($, on) => {
    const seen = world(on, [label('medium'), label('xhigh')])
    await turn($, LONG, { answer: '変更点:\n1. 型定義\n2. API 層\n3. 呼び出し元\nこの順で移行しますか？' })
    await turn($, 'OK')
    expect(seen.inputs[1]!.split('\n').pop()).toBe('[request] go ahead with what [prev_answer_tail] proposed (the reply was: OK)')
    expect(seen.status.at(-1)).toBe('xhigh (reply to question)')
  })

  test('a picked option is judged by its text', async ($, on) => {
    const seen = world(on, [label('xhigh'), label('medium')])
    await turn($, LONG, { answer: '設計しました。\n1. 案2で実装を進める\n2. 設計を見直す\n3. コミットして終了' })
    await turn($, '3で')
    expect(seen.inputs[1]).toContain('[selected] 3: コミットして終了')
    expect(seen.sent).toEqual(['xhigh', 'medium'])
    expect(seen.status.at(-1)).toBe('medium (choice 3)')
  })

  test('options offered before a tool call count when a closing line ends the turn', async ($, on) => {
    const seen = world(on, [label('xhigh'), label('medium')])
    const offer = '設計しました。\n1. 案2で実装を進める\n2. 設計を見直す\n3. コミットして終了'
    await turn($, LONG, { steps: 2, texts: [offer, '結果が届いたらお知らせします。'], answer: '結果が届いたらお知らせします。' })
    await turn($, '3')
    expect(seen.inputs[1]).toContain('[selected] 3: コミットして終了')
    expect(seen.status.at(-1)).toBe('medium (choice 3)')
  })

  test('options in the final text win over earlier ones', async ($, on) => {
    const seen = world(on, [label('xhigh'), label('low')])
    const early = '手順:\n1. 調べる\n2. 直す\n3. 全体を見直す'
    const final = '直しました。\n1. コミットする\n2. 続けて直す\n3. 終了する'
    await turn($, LONG, { steps: 2, texts: [early, final], answer: final })
    await turn($, '3')
    expect(seen.inputs[1]).toContain('[selected] 3: 終了する')
  })

  test('a short reply to a question is judged against it', async ($, on) => {
    const seen = world(on, [label('xhigh'), label('low')])
    await turn($, LONG, { answer: 'テストが通りました。コミットしますか？' })
    await turn($, 'はい')
    expect(seen.inputs.length).toBe(2)
    expect(seen.inputs[1]).toContain('[prev_answer_tail] テストが通りました。コミットしますか？')
    expect(seen.sent).toEqual(['xhigh', 'low'])
    expect(seen.status.at(-1)).toBe('low (reply to question)')
  })

  test('a number that was not offered is a plain short prompt', async ($, on) => {
    const seen = world(on, [label('high')])
    await turn($, LONG, { answer: '1. 直す\n2. 残す\n以上で完了です。' })
    await turn($, '5')
    expect(seen.inputs.length).toBe(2)
    expect(seen.inputs[1]!.split('\n').pop()).toBe('[request chars=1] 5')
  })

  test('an AskUserQuestion answer re-judges the rest of the turn', async ($, on) => {
    const seen = world(on, [label('xhigh'), label('medium')])
    on('tool.call', async () => ({
      result: {
        questions: [
          {
            question: '次にどう進めますか？',
            header: '進め方',
            options: [{ label: '実装する' }, { label: 'コミットして終了', description: '差分をコミットするだけ' }],
            multiSelect: false,
          },
        ],
        answers: { '次にどう進めますか？': 'コミットして終了' },
      },
    }))
    const turnId = 'ask-1'
    await $.turn.start({ text: LONG, turnId })
    const step = async (index: number) => {
      const stream = $.turn.step({ turnId, index, model: 'claude-opus-5-5', effort: 'xhigh', messageCount: 1 })
      for await (const _ of stream) void _
      await stream.result
    }
    await step(0)
    await $.tool.call({ tool: 'AskUserQuestion', questions: [] })
    await step(1)
    await $.turn.complete({ turnId, answer: '', durationMs: 1000, isAborted: false, reason: 'answer' })
    expect(seen.inputs[1]).toContain('[selected] 進め方: コミットして終了 — 差分をコミットするだけ')
    expect(seen.inputs[1]).toContain('[prev_answer_tail] 次にどう進めますか？')
    expect(seen.sent).toEqual(['xhigh', 'medium'])
    expect(seen.status.at(-1)).toBe('xhigh → medium (asked: 進め方)')
    const { text } = await run($, 'log')
    expect(text).toContain('-> medium')
    expect(text).toContain('asked 進め方')
  })

  test('a notice turn re-judged from an AskUserQuestion answer is logged as asked, not as a notice', async ($, on) => {
    world(on, [label('high'), label('medium')])
    on('tool.call', async () => ({
      result: {
        questions: [{ question: '次にどう進めますか？', header: '進め方', options: [{ label: '実装する' }, { label: '終了する' }], multiSelect: false }],
        answers: { '次にどう進めますか？': '終了する' },
      },
    }))
    await turn($, LONG)
    await turn($, NOTICE, {
      steps: 2,
      between: async index => {
        if (index === 0) await $.tool.call({ tool: 'AskUserQuestion', questions: [] })
      },
    })
    const { text } = await run($, 'log')
    expect(text).toContain('high -> medium\tasked 進め方')
    expect(text).not.toContain('asked task notice')
  })

  test('a short first prompt keeps the session effort', async ($, on) => {
    const { sent } = world(on, [])
    await turn($, '続けて')
    expect(sent).toEqual(['xhigh'])
  })

  test('a first prompt on a model not routed asks nothing and says so', async ($, on) => {
    const seen = world(on, [label('high')])
    on('session.model', async () => ({ value: 'claude-haiku-4-5-20251001' }))
    await turn($, LONG, { model: 'claude-haiku-4-5-20251001' })
    expect(seen.inputs).toEqual([])
    expect(seen.status).toEqual(['not routed (claude-haiku-4-5-20251001)'])
  })

  test("a first prompt on a model not routed asks nothing under a provider's id either", async ($, on) => {
    const seen = world(on, [label('high')])
    const model = 'us.anthropic.claude-opus-4-1-20250805-v1:0'
    on('session.model', async () => ({ value: model }))
    await turn($, LONG, { model })
    expect(seen.inputs).toEqual([])
    expect(seen.status).toEqual([`not routed (${model})`])
  })

  test('a switch to a routed model is judged from the next prompt; a switch away stops judging', async ($, on) => {
    const seen = world(on, [label('high')])
    on('session.model', async () => ({ value: 'claude-opus-4-1' }))
    const switchTo = (from: string, to: string) =>
      $.classic.PostModelSwitch({ from_model: from, to_model: to, requested_model: null } as never)
    await turn($, LONG, { model: 'claude-opus-4-1' })
    await switchTo('claude-opus-4-1', 'claude-opus-5-5')
    await turn($, LONG, { effort: 'medium' })
    expect(seen.sent).toEqual(['xhigh', 'high'])
    await switchTo('claude-opus-5-5', 'claude-opus-4-1')
    await turn($, LONG, { model: 'claude-opus-4-1' })
    expect(seen.inputs.length).toBe(1)
    expect(seen.status.at(-1)).toBe('not routed (claude-opus-4-1)')
  })

  test('/effort on a model not routed leaves routing as it was', async ($, on) => {
    const seen = world(on, [label('high')])
    on('session.model', async () => ({ value: 'claude-opus-4-1' }))
    on('command.run', { command: 'effort' }, async () => ({ text: '' }))
    await turn($, LONG, { model: 'claude-opus-4-1' })
    await effort($, 'high')
    expect(seen.status.at(-1)).toBe('not routed (claude-opus-4-1)')
    await $.classic.PostModelSwitch({ from_model: 'claude-opus-4-1', to_model: 'claude-opus-5-5', requested_model: null } as never)
    await turn($, LONG, { effort: 'medium' })
    expect(seen.sent.at(-1)).toBe('high')
    expect(seen.inputs.length).toBe(1)
  })

  test('a first prompt on a routed model is judged when the session names it', async ($, on) => {
    const { sent } = world(on, [label('high')])
    on('session.model', async () => ({ value: 'claude-opus-5-5' }))
    await turn($, LONG)
    expect(sent).toEqual(['high'])
  })

  test('a failed or unmatched judgment inherits the previous level', async ($, on) => {
    const { sent } = world(on, [label('medium'), new Error('api down'), 'nonsense'])
    await turn($, LONG)
    await turn($, LONG)
    await turn($, LONG)
    expect(sent).toEqual(['medium', 'medium', 'medium'])
  })

  test('a judgment is bounded in time; one that runs out keeps the previous level', async ($, on) => {
    const seen = world(on, [label('high'), new Error('timed out')])
    await turn($, LONG)
    await turn($, LONG)
    expect(seen.timeouts.every(ms => typeof ms === 'number' && ms > 0 && ms <= 5000)).toBe(true)
    expect(seen.sent).toEqual(['high', 'high'])
    expect(seen.status.at(-1)).toBe('high (error, kept)')
  })

  test('a first request sent before the judgment is in waits for it', async ($, on) => {
    let answer = (_: string) => {}
    const judged = new Promise<string>(resolve => (answer = resolve))
    const sent: unknown[] = []
    mock.store(on)
    mock.clock(on)
    on('model.complete', async () => ({ value: { isAnswered: true, text: await judged, usage: {} } }) as never)
    on('turn.start', async ($, e) => ({ turnId: e.turnId }))
    on('turn.step', async function* ($, e) {
      sent.push(e.effort)
      return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null }
    })
    on('turn.complete', async ($, e) => ({ text: e.answer }))
    on('ui.status', async () => ({ value: undefined }))
    // The engine sends the first request after 3 s, turn.start's hook done or not.
    const starting = $.turn.start({ text: LONG, turnId: 'late' })
    await run($, '')
    const stream = $.turn.step({ turnId: 'late', index: 0, model: 'claude-opus-5-5', effort: 'xhigh', messageCount: 1 })
    const stepping = (async () => {
      for await (const _ of stream) void _
      await stream.result
    })()
    await run($, '')
    expect(sent).toEqual([])
    answer('low')
    await Promise.all([starting, stepping])
    await $.turn.complete({ turnId: 'late', answer: '', durationMs: 1000, isAborted: false, reason: 'answer' })
    expect(sent).toEqual(['low'])
    expect((await run($, 'log')).text).toContain('- -> low\tauto\t1 steps')
  })

  test('off mid-turn leaves the rest of the turn to the session effort', async ($, on) => {
    const seen = world(on, [label('low')])
    await turn($, LONG, { steps: 12, between: async index => (index === 0 ? run($, 'off') : undefined) })
    expect(seen.sent).toEqual(['low', ...fill(11, 'xhigh')])
    expect(seen.status.at(-1)).toBe('off (/effort applies)')
  })

  test('a reply naming the label in other words is still read', async ($, on) => {
    const { sent } = world(on, ['High.'])
    await turn($, LONG)
    expect(sent).toEqual(['high'])
  })

  test("a subagent's own turn is not judged, and the main turn keeps counting its errors", async ($, on) => {
    const seen = world(on, [label('medium'), label('xhigh')])
    on('tool.call', async () => ({ result: { stdout: '', stderr: 'boom', interrupted: false }, isError: true }))
    await turn($, LONG, {
      steps: 4,
      between: async index => {
        // A background subagent starts its own turn while the main one runs.
        if (index === 0) await $.turn.start({ text: 'Reply with the single word OK.', turnId: 'sub-1', agentId: 'agent-1' } as never)
        if (index < 2) await $.tool.call({ tool: 'Bash', command: 'false' })
      },
    })
    expect(seen.inputs.length).toBe(1)
    expect(seen.sent).toEqual(['medium', 'medium', 'high', 'high'])
    expect(seen.status.at(-1)).toBe('medium → high (raised after 2 tool errors)')
  })

  test('subagent steps are left alone', async ($, on) => {
    const { sent } = world(on, [label('medium')])
    await turn($, LONG, { agentId: 'agent-1' })
    expect(sent).toEqual(['xhigh'])
  })

  test('a model without effort stays without it', async ($, on) => {
    const { sent } = world(on, [label('medium')])
    await turn($, LONG, { effort: undefined })
    expect(sent).toEqual([undefined])
  })

  test('off leaves effort to /effort; on resumes routing', async ($, on) => {
    const { sent } = world(on, [label('medium')])
    const { text } = await run($, 'off')
    expect(text).toContain('off (/effort applies)')
    await turn($, LONG)
    await run($, 'on')
    await turn($, LONG)
    expect(sent).toEqual(['xhigh', 'medium'])
  })

  test('the status line names the level and why it was kept', async ($, on) => {
    const seen = world(on, [label('xhigh'), new Error('api down')])
    await turn($, '続けて')
    await turn($, LONG)
    await turn($, LONG)
    expect(seen.status).toEqual(['xhigh (session effort, short prompt, kept)', 'xhigh', 'xhigh (error, kept)'])
  })

  test('an unknown argument is refused', async ($, on) => {
    world(on, [])
    const { text } = await run($, 'medium')
    expect(text).toContain('unknown "medium"')
  })

  test('log clear empties the log', async ($, on) => {
    world(on, [label('medium')])
    await turn($, LONG)
    expect((await run($, 'log')).text).toContain('1 turns logged')
    expect((await run($, 'log clear')).text).toBe('log cleared.')
    expect((await run($, 'log')).text).toBe('no turns logged yet.')
  })

  test('log shows each turn as prev -> level with its steps', async ($, on) => {
    world(on, [label('xhigh'), label('medium')])
    await turn($, LONG)
    await turn($, LONG)
    const { text } = await run($, 'log')
    expect(text).toContain('2 turns logged')
    expect(text).toContain('xhigh -> medium\tauto\t1 steps')
  })

  test('eval scores every case and counts judgments that are too low', async ($, on) => {
    world(on, Array.from({ length: 50 }, () => label('medium')))
    const { text } = await run($, 'eval')
    expect(text).toMatch(/^eval: \d+\/36 match, \d+ judged too low/)
    expect(text).toContain('LOW ctx-still-broken')
  })
})
