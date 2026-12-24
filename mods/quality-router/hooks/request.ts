import type { Option, TurnSignals } from '../types'
import { MIN_CHARS, oneLine, tail } from './main-effort'

// Pure: what a prompt is, before it is judged. Whether the model is one to
// route, whether the prompt is the person's request, and how to read it (a
// pick of an offered option, an agreement, a request). Copied from
// effort-router (hooks/route.ts, in this marketplace), since a mod cannot
// import another: tests/request.test.ts runs the same cases as that mod's
// tests. Fix both together.

const MAX_OPTIONS = 10
const OPTION_CHARS = 150
const ASK_TAIL_CHARS = 200

// Routed: Opus, Sonnet and Haiku from 5.5 on, Fable and Mythos from 5.1 on, the
// models that keep the prompt cache across effort changes. A later version
// (Opus 6, Sonnet 5.6) is routed too.
// Major and minor, each a number of its own: 4.15 comes before 5.5.
const ROUTED_FROM: Readonly<Record<string, readonly [number, number]>> = {
  opus: [5, 5],
  sonnet: [5, 5],
  haiku: [5, 5],
  fable: [5, 1],
  mythos: [5, 1],
}

export function isRouted(model: string): boolean {
  const found = /claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2})(?!\d))?/.exec(model)
  if (!found) return false
  const [fromMajor, fromMinor] = ROUTED_FROM[found[1]!]!
  const major = Number(found[2])
  return major > fromMajor || (major === fromMajor && Number(found[3] ?? 0) >= fromMinor)
}

// A prompt that is not the person's request, by what it is: it carries on
// the work before it, so the turn keeps that level and is not judged.
export type Notice = 'task notice' | 'agent message' | 'plugin message' | 'continuation' | 'relayed message'

// Where a prompt came from, as `prompt.submit` names it (PromptOrigin); a
// plugin's names the plugin, and `asUser` when it sent the person's words.
export type Origin = { readonly kind: string; readonly name?: string; readonly asUser?: boolean }

const NOTICE_ORIGINS: Readonly<Record<string, Notice>> = {
  'task-notification': 'task notice',
  peer: 'agent message',
  'peer-send-message': 'agent message',
  'projects-relay': 'relayed message',
  observer: 'relayed message',
  'observer-activity': 'relayed message',
  'auto-continuation': 'continuation',
}

// What a prompt that is not the person's request is, or null for a request.
// The engine's origin settles it: the person's own (typed, from the SDK, the
// bridge, a schedule, a channel, a plugin's `asUser`) is a request whatever it
// starts with. A prompt of no known origin is told by the frame it starts with.
export function noticeOf(text: string, origin?: Origin): Notice | null {
  if (origin !== undefined && origin.kind !== 'unclassified') {
    if (origin.kind === 'plugin') return origin.asUser === true ? null : 'plugin message'
    return NOTICE_ORIGINS[origin.kind] ?? null
  }
  if (/^\s*<task-notification>/.test(text)) return 'task notice'
  if (/^\s*(?:Another Claude session sent a message[^\n]*\n\s*)?<agent-message\b/.test(text)) return 'agent message'
  if (/^\s*The \S+ plugin sent a message:/.test(text)) return 'plugin message'
  return null
}

// A prompt submitted and not yet the start of a turn: its text as it entered
// (as submitted until then), and `isEntering` while the hooks beneath and the
// engine are still taking it in.
export type Submitted<O> = { text: string; origin: O; isEntering?: boolean }

// The prompt a turn starts with, among those submitted (the latest first):
// the one whose text is the turn's, or its last lines under a frame ("The
// <name> plugin sent a message:\n…"). Failing that, the one still entering: a
// prompt submitted while idle starts its turn before it has entered, with
// whatever text the hooks beneath made of it; with two entering there is no
// telling which. `rest` is what stays for later turns: the prompts after it,
// which wait behind this turn for their own (those before it were delivered
// into the turn before), or all of them when the turn's is not among them.
export function claim<O>(
  text: string,
  submitted: ReadonlyArray<Submitted<O>>,
): { origin: O | undefined; rest: ReadonlyArray<Submitted<O>> } {
  const turn = text.trim()
  let at = -1
  for (let i = submitted.length - 1; i >= 0 && at < 0; i--) {
    const one = submitted[i]!.text.trim()
    if (one !== '' && (turn === one || turn.endsWith(`\n${one}`))) at = i
  }
  if (at < 0) {
    const entering = submitted.flatMap((one, i) => (one.isEntering === true ? [i] : []))
    if (entering.length === 1) at = entering[0]!
  }
  return at < 0 ? { origin: undefined, rest: submitted } : { origin: submitted[at]!.origin, rest: submitted.slice(at + 1) }
}

// CRLF reads as LF; full-width digits and letters as ASCII; a circled
// number as "1.".
function normalize(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[０-９Ａ-Ｚａ-ｚ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[①-⑳]/g, c => `${c.charCodeAt(0) - 0x2460 + 1}.`)
}

function cleanOption(text: string): string {
  const line = oneLine(text.replace(/\*\*|`/g, '').replace(/\|\s*$/, '').replace(/\s*\|\s*/g, ' / '))
  return line.length <= OPTION_CHARS ? line : `${line.slice(0, OPTION_CHARS)}…`
}

const OPTION_LINE = /^\s*(?:[-*+]\s+)?(?:\*\*)?(?:案|option\s*)?[(（]?(\d{1,2}|[A-Za-z])(?:[.．)）:：、])(?:\*\*)?\s*(?!\d)(.+)$/i
const OPTION_ROW = /^\s*\|\s*(?:\*\*)?(\d{1,2}|[A-Za-z])(?:\*\*)?\s*\|(.+)$/

// Whether `key` is the one after `last` in a run: 2 after 1, b after a.
function follows(key: string, last: string): boolean {
  return /^\d/.test(last) ? key === String(Number(last) + 1) : key === String.fromCharCode(last.charCodeAt(0) + 1)
}

// The last run of numbered or lettered lines in the answer (a list, or the
// rows of a table). A run starts at 1 or a, goes on in order, and has two
// lines at least: a line of prose that only looks lettered ("e.g. …",
// "C:\…", "A: …") starts none and joins none. Lines inside a code block are
// code, not options.
export function optionsOf(answer: string): Option[] {
  let run: Option[] = []
  let last: Option[] = []
  let inCode = false
  for (const raw of normalize(answer).split('\n')) {
    if (/^\s*(```|~~~)/.test(raw)) {
      inCode = !inCode
      continue
    }
    if (inCode) continue
    const found = OPTION_LINE.exec(raw) ?? OPTION_ROW.exec(raw)
    if (!found) continue
    const key = /^\d/.test(found[1]!) ? String(Number(found[1])) : found[1]!.toLowerCase()
    const text = cleanOption(found[2]!)
    if (text === '') continue
    if (key === '1' || key === 'a') run = [{ key, text }]
    else if (run.length > 0 && run.length < MAX_OPTIONS && follows(key, run[run.length - 1]!.key)) run.push({ key, text })
    else continue
    if (run.length > 1) last = run
  }
  return last
}

// Whether the answer ends by offering choices or asking something.
export function asksOf(answer: string, options: readonly Option[]): boolean {
  if (options.length > 0) return true
  const end = tail(answer, ASK_TAIL_CHARS)
  return /[?？]/.test(end) || /(ますか|でしょうか|しましょうか|いかがですか|ませんか)/.test(end)
}

const KEY = /\b(\d{1,2}|[A-Za-z])\b/g
const FILLER =
  /選択肢|オプション|option|and|please|お願い|おねがい|いたします|致します|します|ください|下さい|進めて|すすめて|して|やって|実行|でいい|いい|です|案|番|目|で|を|に|は|と|も|の|よ|ね|[\s、,。.．!！&+・/／~〜]/gi

// The offered options a reply picks ("2", "2で", "1と3でお願いします"), or
// null when it is anything else or names a key that was not offered. "2はいい"
// may turn the option down as well as pick it, so it is left to be judged.
export function picked(text: string, options: readonly Option[]): Option[] | null {
  if (options.length === 0) return null
  const line = normalize(text).trim()
  const keys = [...line.matchAll(KEY)].map(found => found[1]!.toLowerCase())
  if (keys.length === 0 || /は(?:もう)?(?:いい|良い)/.test(line)) return null
  if (line.replace(KEY, '').replace(FILLER, '') !== '') return null
  const chosen = keys.map(key => options.find(one => one.key === key))
  if (chosen.some(one => one === undefined)) return null
  return chosen.filter((one, i): one is Option => one !== undefined && chosen.indexOf(one) === i)
}

const AGREE =
  /^(?:ok|okay|おk|おけ|おっけー|オッケー|はい|うん|ええ|了解|りょうかい|承知|yes|yep|sure|please|go|ahead|lgtm|お願い|おねがい|よろしく|頼む|頼みます|どうぞ|ぜひ|それで|これで|そう|いい|良い|進めて|すすめて|やって|続けて|つづけて|続き|続行|して|します|いたします|致します|ください|下さい|です|じゃあ|では|で|よ|ね|も|お)+$/

// Whether the prompt only agrees or says go on ("OK", "はい、進めてください",
// "続けて"), naming no work of its own. "いいえ", "やめて", "もういい" do not.
export function isAgreement(text: string): boolean {
  return AGREE.test(normalize(text).toLowerCase().replace(/[\s、,。.．!！~〜…・]/g, ''))
}

export type Route = { why: 'auto' | 'choice' | 'reply'; selected: readonly Option[] }
export type Plan = { kind: 'keep' } | ({ kind: 'judge' } & Route)

// How to read this prompt: a pick of offered options, a short agreement to a
// question, a short agreement with nothing to read it against, or a request
// (a short one naming its own work, or declining, included).
export function plan(text: string, prev: TurnSignals | null): Plan {
  const selected = picked(text, prev?.options ?? [])
  if (selected) return { kind: 'judge', why: 'choice', selected }
  if (text.length >= MIN_CHARS || !isAgreement(text)) return { kind: 'judge', why: 'auto', selected: [] }
  if (prev?.asks === true) return { kind: 'judge', why: 'reply', selected: [] }
  return { kind: 'keep' }
}
