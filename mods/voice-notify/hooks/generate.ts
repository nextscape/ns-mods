// Making the fixed phrases: what is there, what is missing, and making it,
// once per machine at a time.

import type { EngineInterface } from 'claude-code'

import { engineVersion, synthesize } from './engine'
import { context, removeFiles, writeLog } from './io'
import { jobsStamp, phraseBusy, phraseJobs } from './phrases'
import type { PhraseJob, PhraseState } from './phrases'
import type { Ctx, Runtime } from './runtime'
import { speechText } from './text'
import { isDeadPart, synthParams } from './voicevox'

const REMAKE_POLL_MS = 2000

const progressPath = (root: string) => `${root}/state/phrases-progress`
const stampPath = (root: string) => `${root}/state/phrases-stamp`

// `remake`: the stamp a run of `force` works towards, and `failed` how many it
// failed to make so far; a run cut short goes on from there (resumePhrases).
type Progress = { done: number; total: number; remake?: string; failed?: number }

async function readProgress($: EngineInterface, root: string): Promise<(Progress & { at: number }) | null> {
  const path = progressPath(root)
  try {
    const p = JSON.parse(await $.fs.read(path)) as Progress
    return { ...p, at: (await $.fs.stat(path)).mtimeMs }
  } catch {
    return null
  }
}

export async function phraseState($: EngineInterface, ctx: Ctx): Promise<PhraseState> {
  const jobs = phraseJobs(ctx.cfg, ctx.root)
  let missing = 0
  for (const j of jobs) if (!(await $.fs.exists(j.path))) missing++
  const stamp = await $.fs.read(stampPath(ctx.root)).catch(() => '')
  const want = jobsStamp(jobs, ctx.cfg)
  const p = await readProgress($, ctx.root)
  const busy = ctx.rt.generating || phraseBusy(p, await $.clock.now())
  return {
    total: jobs.length,
    missing,
    current: stamp.trim() === want,
    busy,
    progress: p && p.done < p.total ? { done: p.done, total: p.total, isRemake: p.remake === want } : null,
  }
}

// Every wav under the folders of the voices in use, at any depth, and the part
// files left by a run that was killed. `force` deletes the wavs no job
// names. Playing picks from all the wav files in a folder, so an old NN.wav
// would keep saying a phrase that is gone: one left after the wording shrank,
// or a whole folder config.json emptied, which no job names.
async function phraseFiles($: EngineInterface, root: string, jobs: readonly PhraseJob[]): Promise<{ wavs: string[]; dead: string[] }> {
  const wavs: string[] = []
  const dead: string[] = []
  const now = await $.clock.now()
  const walk = async (dir: string): Promise<void> => {
    let entries: Awaited<ReturnType<EngineInterface['fs']['list']>>
    try {
      entries = await $.fs.list(dir)
    } catch {
      // Not made yet.
      return
    }
    for (const f of entries) {
      if (f.kind === 'dir') await walk(`${dir}/${f.name}`)
      else if (f.kind === 'file' && f.name.endsWith('.wav')) wavs.push(`${dir}/${f.name}`)
      else if (isDeadPart(f, now)) dead.push(`${dir}/${f.name}`)
    }
  }
  for (const speaker of new Set(jobs.map(j => j.speaker))) await walk(`${root}/phrases/${speaker}`)
  return { wavs, dead }
}

// Makes what is missing (all of it with `force`), then records which settings
// they were made with (the stamp). `force` puts each new phrase over the old
// one, so an engine that stops midway leaves the old ones to play. `resume`
// goes on with a `force` cut short, when the settings are still the same.
// With no phrase there yet, every one is made now as with `force`: cut short,
// it too goes on, and its phrases are known to match the settings.
export async function generatePhrases($: EngineInterface, ctx: Ctx, remakeAll: boolean, resume = false): Promise<void> {
  if (ctx.rt.generating) return
  ctx.rt.generating = true
  try {
    const jobs = phraseJobs(ctx.cfg, ctx.root)
    const stamp = stampPath(ctx.root)
    const want = jobsStamp(jobs, ctx.cfg)
    const force = remakeAll || (await phraseFiles($, ctx.root, jobs)).wavs.length === 0
    const before = resume ? await readProgress($, ctx.root) : null
    const from = before && before.remake === want ? before.done : 0
    let failed = from > 0 ? (before?.failed ?? 0) : 0
    const note = (done: number) =>
      $.fs.write(progressPath(ctx.root), JSON.stringify({ done, total: jobs.length, ...(force ? { remake: want, failed } : {}) } satisfies Progress))
    // Said before anything is deleted or made: until the first phrase is done
    // (seconds, or minutes on a slow engine) another session starting up would
    // find phrases missing and nobody making them, and make them too.
    await note(from)
    if (force) await removeFiles($, [stamp])
    // Phrases kept from before are known to match only when the stamp says
    // so (0.2.0's lack the lead silence). Otherwise no stamp is written, and
    // doctor goes on asking for `setup force`.
    const keptCurrent = force || (await $.fs.read(stamp).catch(() => '')).trim() === want
    let made = 0
    let kept = 0
    for (const [i, job] of jobs.entries()) {
      if (i < from) continue
      if (!force && (await $.fs.exists(job.path))) kept++
      else {
        // phraseJobs names only the voices in use, each one in `speakers`.
        const voice = { name: job.speaker, id: ctx.cfg.speakers[job.speaker]!.id }
        const r = await synthesize($, synthParams(ctx.cfg, voice, ctx.root, ctx.os), speechText(job.text, ctx.cfg.speech), job.path)
        if ('error' in r) failed++
        else made++
      }
      await note(i + 1)
    }
    const { wavs, dead } = await phraseFiles($, ctx.root, jobs)
    const named = new Set(jobs.map(j => j.path))
    await removeFiles($, [...dead, ...(force && failed === 0 ? wavs.filter(p => !named.has(p)) : [])])
    if (failed === 0 && (kept === 0 || keptCurrent)) await $.fs.write(stamp, want)
    await writeLog($, ctx, failed ? 'WARN' : 'INFO', 'phrases', `生成 ${made} 件 / 既存流用 ${kept} 件 / 失敗 ${failed} 件`)
  } finally {
    ctx.rt.generating = false
  }
}

// `force` asked for while phrases are being made (a session starting up fills
// in what is missing by itself): made once that is over, as it keeps the old
// ones.
export async function remakeAfter($: EngineInterface, ctx: Ctx): Promise<void> {
  if (ctx.rt.remakeWaits) return
  ctx.rt.remakeWaits = true
  try {
    while (ctx.rt.generating || phraseBusy(await readProgress($, ctx.root), await $.clock.now())) await $.clock.sleep(REMAKE_POLL_MS)
  } finally {
    ctx.rt.remakeWaits = false
  }
  await generatePhrases($, ctx, true)
}

// From session.start: makes the rest only when some are missing (or a `force`
// was cut short), no other session is making them and the engine answers.
// Phrases that are only out of date (the settings changed) are not remade;
// doctor asks for `setup force`.
export async function resumePhrases($: EngineInterface, rt: Runtime): Promise<void> {
  const ctx = await context($, rt)
  if (!ctx) return
  const st = await phraseState($, ctx)
  const p = await readProgress($, ctx.root)
  const cut = p !== null && p.remake !== undefined && p.done < p.total
  if (st.busy || (st.missing === 0 && !cut)) return
  if (!(await engineVersion($, ctx.cfg.enginePort))) return
  await generatePhrases($, ctx, cut, cut)
}
