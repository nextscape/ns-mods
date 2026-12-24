import type { Level, TurnSignals } from '../types'
import { LEVELS, down, maxLevel, rank } from './levels'
import type { Route } from './request'

// Pure judgment of the main loop's level. Adapted from effort-router v0.3.0
// (hooks/route.ts, in this marketplace): compose, compact, the one-word labels and the
// one-level-a-turn drop; max, the second-judgment confirm and the judged
// value are new here.

// The classifier must answer a label verbatim, so labels are single words
// and their definitions lead the text it reads.
export const LABELS: readonly string[] = LEVELS

// The classifier's own instruction: the [rubric] in its input defines the labels.
export function classifier(labels: readonly string[]): string {
  return `Classify the text by its [rubric]. Answer with exactly one word, one of: ${labels.join(', ')}. No other words.`
}

// A judgment is waited for (by the turn's first request, or by a subagent's
// start), and a hook's time limit stops while a `$` call runs, so the call is
// bounded by its own clock; past it there is no judgment, as for a failed call.
export const JUDGE_TIMEOUT_MS = 4_000

// The label a reply names: its first word, whatever case, marks or
// punctuation wrap it ("High.", "**xhigh**").
export function labelOf<T extends string>(labels: readonly T[], reply: string | undefined): T | undefined {
  const first = reply?.toLowerCase().match(/^[^a-z]*([a-z]+)/)?.[1]
  return labels.find(label => label === first)
}

// Set from docs/decisions/effort-cache.md (Task 1).
export const DOWN_CONFIRM_TURNS: 1 | 2 = 1
export const MID_TURN_BUMP = true

const RUBRIC = [
  '[rubric] Judge how much reasoning the [request] needs, reading it in the context of [prev]. Judge by the thinking it takes, not by whether code changes:',
  'medium = nothing to work out: a fact or status answered in a line or two, a confirmation, a typo or one-spot text fix, a commit or push, thanks or closing;',
  'high = ordinary work with a clear approach: a small code change, a rename, adding a test, explaining how code, a setting or a concept works, reviewing one function or a small diff;',
  'xhigh = anything that must find a cause (a failing test, an error, a stack trace, slowness, "it does not work"), design or planning, reviewing a plan, a design, a schema or a procedure for gaps, a multi-file change, deep analysis, or a follow-up that continues such work (implementing an option just chosen from a design, a fix that still fails);',
  'max = a cause still not found after a fix already failed ([prev] tool_errors above 0 and the same problem goes on), an irreversible design, migration or data decision, or an explicit request for the deepest possible analysis.',
].join(' ')

// Added only when they apply, so an ordinary request reads the rubric alone.
const CHOICE_RULE =
  '[choice] The [request] picks the [selected] options the previous answer offered: judge the work those options name on the same scale (a commit or closing is medium, implementing a design is xhigh), however heavy the previous turn was.'
const REPLY_RULE =
  '[reply] The [request] is a short reply agreeing to what [prev_answer_tail] proposed or asked. Read it as a request for that proposed work, stated in full, and judge that work on the same scale; the agreement itself weighs nothing (agreeing to a commit is medium, to a design or to investigating a cause is xhigh).'

// Prompts this short made only of agreement ("続けて", "OK") skip the
// classifier and inherit, unless they answer a question (request.ts, plan).
export const MIN_CHARS = 20

const PREV_REQUEST_CHARS = 100
const ANSWER_TAIL_CHARS = 300
const REQUEST_HEAD_CHARS = 600
const REQUEST_TAIL_CHARS = 200

export function levelOf(label: string | undefined): Level | undefined {
  return labelOf(LEVELS, label)
}

// Code and stack traces become markers: the signal stays, the tokens go.
export function compact(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/```[ \t]*([^\s`]*)[^\n`]*\n([\s\S]*?)```/g, (_, lang: string, body: string) => {
      const lines = body.split('\n').filter(Boolean).length
      return `[code${lang ? `: ${lang}` : ''} ${lines} lines]`
    })
    // A frame: a JavaScript `at …` line, or a Python `File "…", line N` line
    // with the source line(s) Python prints under it, indented deeper.
    .replace(/(?:^[ \t]*(?:at .+|File ".+", line \d+.*(?:\n[ \t]{4,}\S.*){0,2})\n?){3,}/gm, run => {
      const lines = run.split('\n').filter(Boolean).length
      return `[stack trace: ${lines} lines]\n`
    })
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function clip(text: string): string {
  if (text.length <= REQUEST_HEAD_CHARS + REQUEST_TAIL_CHARS) return text
  return `${text.slice(0, REQUEST_HEAD_CHARS)} … ${text.slice(-REQUEST_TAIL_CHARS)}`
}

export function tail(text: string, chars = ANSWER_TAIL_CHARS): string {
  const line = oneLine(compact(text))
  return line.length <= chars ? line : `…${line.slice(-chars)}`
}

export function head(text: string, chars = PREV_REQUEST_CHARS): string {
  const line = oneLine(compact(text))
  return line.length <= chars ? line : `${line.slice(0, chars)}…`
}

// What the classifier reads: the previous turn as signals and two short
// excerpts, then this request, compacted and clipped.
export function compose(
  request: string,
  prev: TurnSignals | null,
  recent: ReadonlyArray<Level | null>,
  route: Route = { why: 'auto', selected: [] },
): string {
  const { why, selected } = route
  const lines: string[] = [RUBRIC]
  if (why === 'choice') lines.push(CHOICE_RULE)
  if (why === 'reply') lines.push(REPLY_RULE)
  if (prev) {
    const max3 = maxLevel(...recent) ?? 'default'
    lines.push(
      `[prev] effort=${prev.level ?? 'default'} steps=${prev.steps} tools=${prev.tools} tool_errors=${prev.toolErrors} dur=${Math.round(prev.durationMs / 1000)}s max3=${max3}`,
      `[prev_request] ${prev.request}`,
      `[prev_answer_tail] ${prev.answerTail}`,
    )
  }
  // A bare "OK" pulls the judgment down whatever it agrees to, so a reply is
  // stated as the request for the proposed work it is.
  lines.push(
    why === 'reply'
      ? `[request] go ahead with what [prev_answer_tail] proposed (the reply was: ${clip(compact(request))})`
      : `[request chars=${request.length}] ${clip(compact(request))}`,
  )
  if (selected.length > 0) lines.push(`[selected] ${selected.map(one => `${one.key}: ${one.text}`).join(' | ')}`)
  return lines.join('\n')
}

// The level the next turn starts from: the previous turn's before its mid-turn
// bump, so a bump counts once and does not pass from turn to turn.
export function carried(prev: TurnSignals | null): Level | null {
  if (prev === null) return null
  return prev.base === undefined ? prev.level : prev.base
}

// Up at once; down one level a turn at most. With confirm 2, down only when
// the previous turn was also judged lower than the level it ran at.
export function limitDown(
  judged: Level,
  prev: TurnSignals | null,
  confirm: 1 | 2 = DOWN_CONFIRM_TURNS,
): Level {
  const prevLevel = carried(prev)
  if (prevLevel === null || rank(judged) >= rank(prevLevel)) return judged
  if (confirm === 2 && !(prev?.judged && rank(prev.judged) < rank(prevLevel))) return prevLevel
  return maxLevel(judged, down(prevLevel)) ?? judged
}

// 'late': no judgment had arrived (turn.step stopped waiting at its bound, or
// A was off when the turn began); the steps inherited the previous level.
// 'choice', 'reply': judged as a picked option, or as an agreement to a
// question. 'notice': not the person's request, which keeps the level before it.
// 'manual': the person set the effort with /effort, which ran as set.
export type Why = 'auto' | 'short' | 'unsure' | 'error' | 'late' | 'manual' | 'choice' | 'reply' | 'notice'

// base null: the session's own effort, resolved at the step.
export type Decision = { base: Level | null; judged: Level | null; why: Why }

export function decide(
  answer: string | undefined | Error,
  prev: TurnSignals | null,
  confirm: 1 | 2 = DOWN_CONFIRM_TURNS,
  why: Route['why'] = 'auto',
): Decision {
  const kept = carried(prev)
  if (answer instanceof Error) return { base: kept, judged: null, why: 'error' }
  const judged = levelOf(answer)
  if (judged === undefined) return { base: kept, judged: null, why: 'unsure' }
  return { base: limitDown(judged, prev, confirm), judged, why }
}

export function shortDecision(prev: TurnSignals | null): Decision {
  return { base: carried(prev), judged: null, why: 'short' }
}
