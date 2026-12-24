// Shaping text for speech, as pure functions (moved from 0.2.0's notify.ps1
// and lib.ps1).

import type { SpeechConfig } from './config'

export type StopCase = 'ask' | 'trouble' | 'done'
export type ReadingConfig = Pick<SpeechConfig, 'readings' | 'aloneReadings' | 'lowercaseMinLength' | 'keepUppercase'>

// A run of over 200 characters with no end mark matches only by its last 200:
// the matches are not always the whole text up to the last one's end.
const SENTENCE = /[^。！？!?]{1,200}[。！？!?]/g

// As SENTENCE, with an English sentence's end too: a period after a word (not
// after a digit, as in "1. ", nor inside a name, as in config.json).
const SPOKEN = /(?:(?!(?<=[A-Za-z]{2})\.(?= |$))[^。！？!?]){1,200}(?:[。！？!?]|(?<=[A-Za-z]{2})\.(?= |$))/g

const NO_END_MAX = 60

// The first 60 characters of a text with no sentence end near, not cut within
// a half-width word.
function headOf(t: string): string {
  const head = t.slice(0, NO_END_MAX)
  const within = /[!-~]$/.test(head) && /^[!-~]/.test(t.slice(NO_END_MAX))
  const cut = within ? head.replace(/ [!-~]+$/, '') : head
  return `${cut.trimEnd()}。`
}

// Drops what does not read aloud: code blocks, tables, link targets, URLs. A
// URL ends where Japanese begins: no space need come between them.
function stripMarkup(t: string): string {
  return t
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^\s*\|.*$/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/[^\s<>"'`)\]\u0080-\uffff]+/g, '')
}

const squash = (t: string) => t.replace(/\s+/g, ' ').trim()

// A summary told to use no marks may still copy the answer's Markdown.
export function clearSpeech(t: string): string {
  return squash(t.replace(/[`*_#>|[\]]/g, ' '))
}

// The first one or two sentences: the second joins a first of up to
// `shortMax` characters, unless the two pass `twoMax` together.
export function pickSentence(txt: string, opt: { shortMax: number; twoMax: number }): string | null {
  if (!txt) return null
  // A hyphen goes, but for the sign of a number (-1).
  const t = squash(stripMarkup(txt).replace(/[`*#>_]|-(?!\d)|(?<=[A-Za-z0-9])-/g, ' '))
  if (t.length < 4) return null
  const found = [...t.matchAll(SPOKEN)]
  const first = found[0]
  // No sentence end, or none within the first sentence's 200 characters (the
  // first match then begins in its middle): the first 60 characters.
  if (!first || /[^。！？!?\s]/.test(t.slice(0, first.index))) return headOf(t)
  const s1 = first[0]
  const second = found[1]
  // The second joins only when it follows at once (not past a long run).
  if (second && s1.length <= opt.shortMax && second.index === (first.index ?? 0) + s1.length) {
    const two = s1 + second[0]
    if (two.length <= opt.twoMax) return two
  }
  return s1
}

// A word for trouble that only names a thing (エラー処理, 失敗時), or counts
// none of it (失敗は0件, 0件の失敗). エラーログが出ています and エラーコード1
// tell of a real one.
const TROUBLE_NAME = /(?:(?:エラー|例外)の?(?:ハンドリング|ハンドラ|処理|メッセージ|ログ|文言|表示|画面|コード(?!\s*[0-9０-９])|クラス|型|系|ケース|時|通知|判定)|失敗(?:時|通知|判定))(?![がも][^。]{0,6}(?:出|表示|残))/g
const TROUBLE_NONE = /(?:失敗|エラー|不具合|例外|問題)(?:件数|数)?[はがも:：]?\s*(?:[0０](?![0-9０-９.．])|ゼロ)\s*[件個]?|(?<![0-9０-９.,．，])[0０]\s*[件個]の?(?:失敗|エラー|不具合|例外|問題)/g

// The kind of answer, which picks the phrase that leads it, from its last two
// sentences only: "当初はエラーで停止していました。…修正して全件通っています。"
// is not trouble.
export function stopCase(txt: string): StopCase {
  if (!txt) return 'done'
  const t = squash(stripMarkup(txt).replace(/[`*#>_]/g, ' '))
  if (t.length < 2) return 'done'
  const found = [...t.matchAll(SENTENCE)]
  const sentences = found.map(m => m[0])
  const last = found[found.length - 1]
  // What follows the last sentence end, from where the last match ends (the
  // matches' joined length falls short of it past a long run).
  const rest = t.slice(last ? (last.index ?? 0) + last[0].length : 0).trim()
  const parts = rest.length >= 4 ? [...sentences, rest] : sentences
  const tail = parts.slice(-2).join('') || t
  if (/[?？]\s*$/.test(tail)) return 'ask'
  if (/(ますか|ましょうか|でしょうか|いかがですか|どうしますか|どうするか)[。．!！?？]?\s*$/.test(tail)) return 'ask'
  if (/((?:ご判断|ご指示)(?!どおり|通り|のとおり|の通り|いただい|頂い|に従|に沿|に基づ|を受け|を反映|のあった)|ご確認ください|お選びください|お決めください|どちら[にで](?!も)|番号で|教えてください|よろしいですか|いかがでしょう)/.test(tail)) return 'ask'
  // A problem said to be solved is struck out before looking for one that is
  // not ("エラーを修正しました" is done). So is one said not to be there
  // ("エラーはありませんでした"), each on its own: another that is there
  // still counts. "エラーがなくなりません" is not such a one.
  const chk = tail
    .replace(TROUBLE_NAME, '')
    .replace(TROUBLE_NONE, '')
    .replace(/(失敗|エラー|不具合|例外|問題)[をがはも]?[^。]{0,8}?(修正|解決|直し|直り|対処|復旧|解消|通るように)/g, '')
    .replace(/(失敗|エラー|不具合|例外|問題)[はもが]?((なく|無く)(?!な)|ありません|なし|無し|出ていません|出ません|起きていません|起きません|発生していません|発生しません|見つかりません|見つかっていません|していません|しません)/g, '')
  if (/(失敗|エラー|不具合|例外|できませんでした|できていません|通りません|落ちて|未解決|解決していません|原因が分から|うまくいかな|うまくいっていません)/.test(chk)) return 'trouble'
  return 'done'
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const WORD_CHAR = /[A-Za-z0-9_]/

// VOICEVOX spells out Latin letters it has no entry for, and misreads some
// Japanese words (未達 as ひつじたち). The dictionary replaces words first,
// in its order (未達成 before 未達); then long all-caps words go lowercase to
// be read as English words. Where a word begins or ends with a letter, digit
// or _, one more of those beside it leaves it alone (FIX in PREFIX, 3件 in
// 13件; \b would count Japanese as word characters). A Japanese edge has no
// such limit (未達 in KPI未達). A word given an empty reading is left as it
// is, as in convertAlone (to switch a shipped one off).
export function convertReading(text: string, r: ReadingConfig): string {
  if (!text) return text
  let out = text
  for (const [word, reading] of Object.entries(r.readings)) {
    if (!word || !reading) continue
    const before = WORD_CHAR.test(word[0]!) ? '(?<![A-Za-z0-9_])' : ''
    const after = WORD_CHAR.test(word[word.length - 1]!) ? '(?![A-Za-z0-9_])' : ''
    out = out.replace(new RegExp(`${before}${escape(word)}${after}`, 'gi'), () => reading)
  }
  if (r.lowercaseMinLength > 0) {
    const keep = new Set(r.keepUppercase)
    out = out.replace(new RegExp(`(?<![A-Za-z0-9_])[A-Z]{${r.lowercaseMinLength},}(?![A-Za-z0-9_])`, 'g'), w => (keep.has(w) ? w : w.toLowerCase()))
  }
  return out
}

// Kana and kanji; a half-width character other than the space.
const JA = '[\\u3040-\\u30FF\\u3400-\\u9FFF\\u3005]'
const HALF = '[\\x21-\\x7E]'
const GAP = new RegExp(`(?<=${JA})\\s+(?=${HALF})|(?<=${HALF})\\s+(?=${JA})`, 'g')

// The engine pauses at a space, and reads the word after one as if nothing
// came before it ("2 分" as に、わけ). A space between a Japanese character
// and a half-width one is only how the text was typed, so it goes. Between
// two half-width words it keeps them apart; between two Japanese words it is
// a pause somebody meant (a heading and its text).
export function closeGaps(text: string): string {
  return text.replace(GAP, '')
}

const KANJI = '\\u3400-\\u9FFF\\u3005'
// Not after a kanji (実行) or a digit (3行, a counter the engine reads right).
const ALONE_BEFORE = `(?<![${KANJI}0-9０-９])`
// Before the end, a character that is neither kanji (行動) nor hiragana, or a
// particle. Any other hiragana makes it the stem of a verb (行う, 空く,
// 語る), and so does か before the endings of one (行かない, 空かず).
const ALONE_AFTER = `(?=$|[^${KANJI}\\u3040-\\u309F]|[はをのにがでともやへだ]|か(?![なずせれぬんねば])|まで|より|ごと|だけ|など|から|しか|さえ|すら|こそ|ほど|なら|ずつ|そのもの)`

// The engine reads some kanji wrong where they are a word of their own: 行
// as くだり, 値 as ね, 空 as そら. As part of a word it knows (実行, 数値,
// 空気) it reads them right, so the dictionary of speech.readings cannot be
// used: it would replace those too. This one replaces a word only where it
// stands alone, the longest first (行数 before 行), in one pass: a word whose
// reading is itself (戻り値) keeps a shorter one (値) from matching inside
// it. A word given an empty reading is left out (to switch a shipped one
// off).
export function convertAlone(text: string, alone: Record<string, string>): string {
  const words = Object.keys(alone).filter(w => w && alone[w]).sort((a, b) => b.length - a.length)
  if (!text || words.length === 0) return text
  return text.replace(new RegExp(`${ALONE_BEFORE}(?:${words.map(escape).join('|')})${ALONE_AFTER}`, 'g'), w => alone[w]!)
}

// The engine drops the sign of a number: -1 is read as 1.
const sayMinus = (t: string) => t.replace(/(?<![A-Za-z0-9０-９_.)-])-(?=\d)/g, 'マイナス')

// What the engine is sent for a text. The spaces go before the readings (the
// space after も in "も PASS です" would stay once PASS is kana) and after
// them (the space in "npm test" comes to stand after kana).
export function speechText(text: string, r: ReadingConfig): string {
  return closeGaps(convertAlone(convertReading(closeGaps(sayMinus(text)), r), r.aloneReadings))
}

// Haiku may lead with "要約文：" or add a second line (seen 2026-10-06).
export function cleanSummary(raw: string, maxChars: number): { text: string } | { error: string } {
  const lines = raw.split(/\r?\n/).map(s => s.replace(/^\s*(要約|報告)文?\s*[:：]/, '').replace(/\s+/g, ' ').trim())
  const text = lines.find(s => s.length > 0) ?? ''
  if (!text) return { error: 'empty-reply' }
  if (text.length > maxChars * 3) return { error: `too-long (${text.length})` }
  return { text }
}
