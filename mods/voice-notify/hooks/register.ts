import type { Register } from 'claude-code'

import { runCommand } from './commands'
import { onAgentTurn, onMainTurn, onNotice, onPermission, onTask } from './events'
import { resumePhrases } from './generate'
import { background, tidyHome } from './io'
import { inFlight, isCallAsked, isOwnTurn, originOf, trackFlight } from './decide'
import { createRuntime, mainTurn, speech } from './runtime'
import type { Speech } from './runtime'
import { COMMAND } from './setup'

// Prompts kept for the next turn to find its own among (originOf).
const SUBMITTED = 10

// voice-notify: says what happens in Claude Code in a VOICEVOX voice.
//
// - Every hook returns next(e) at once and speaks in the background, so no
//   turn waits for it.
// - What is said comes from pure functions (config, decide, text, phrases,
//   voicevox, os, player, setup, autostart, store), unit-tested directly; the
//   I/O sits in io, engine, speak, events, generate and commands.
// - What happened, and why it stayed silent, goes to <home>/notify.log
//   (the format 0.2.0 wrote).
//
// A hook that could stop an event (gating) lets the event through when it
// throws (.catch).
export const register: Register = on => {
  const rt = createRuntime()

  on('session.start', async ($, e, next) => {
    const r = await next(e)
    await $.command.register({
      name: COMMAND,
      description: '音声通知のミュート切替（on / off / status）と、導入・診断・撤去（setup [force] / doctor / remove）',
      argumentHint: '[on|off|status|setup|doctor|remove]',
      // An `off` typed while a turn works takes effect before the turn's end
      // is read.
      immediate: true,
    })
    void background($, rt, 'config', tidyHome($, rt))
    // Finishes phrases a previous run left half made.
    void background($, rt, 'phrases', resumePhrases($, rt))
    return r
  })

  on('command.run', { command: COMMAND }, async ($, e) => ({ text: await runCommand($, rt, e.args) }))

  on('session.compact', async ($, e, next) => {
    // A precompute does not change the conversation, and a subagent's compact
    // is not the main conversation's turn: neither counts.
    const counts = e.trigger !== 'precompute' && e.agentId === undefined
    if (counts) rt.compacting++
    try {
      return await next(e)
    } finally {
      if (counts) rt.compacting--
    }
  }).catch(($, e, next) => next(e))

  // Where each prompt came from, for the turn it starts (originOf). Noted
  // before `next`: a prompt submitted while idle starts its turn within it.
  on('prompt.submit', async ($, e, next) => {
    // The person has moved on: what is left to say of the turn before is not
    // said. A notice (a background task's end) drops nothing.
    if (isOwnTurn(e.text, e.origin)) for (const s of rt.aboutTurn) s.dropped ??= '次の依頼が来た'
    rt.submitted = [...rt.submitted, { text: e.text, origin: e.origin }].slice(-SUBMITTED)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    rt.working.add(e.turnId)
    // A subagent's run starts here too, naming its agentId (which older
    // engines' types leave out): the main turn it runs inside keeps its record.
    if ((e as { agentId?: string }).agentId !== undefined) return next(e)
    // A Stop may come after its turn's end, so a turn is let go at the next
    // one's start.
    rt.turns.clear()
    rt.turns.set(e.turnId, mainTurn(isOwnTurn(e.text, originOf(e.text, rt.submitted)), rt.flight))
    // This turn's prompt was among those submitted; the rest were delivered
    // into the turn before. A continuation ("") starts with none of them.
    if (e.text !== '') rt.submitted = []
    rt.current = e.turnId
    return next(e)
  })

  // A short reply that called no tool stays silent (decide.ts planStop). The
  // end of a call refused also ends the wait for its permission.
  on('tool.call', async ($, e, next) => {
    const turn = e.agentId === undefined && rt.current ? rt.turns.get(rt.current) : undefined
    if (turn) turn.tools++
    const call = { input: e as unknown as Readonly<Record<string, unknown>>, asked: null as Speech | null }
    rt.calls.add(call)
    try {
      return await next(e)
    } finally {
      rt.calls.delete(call)
      if (call.asked) call.asked.dropped ??= '許可待ちが終わった'
    }
  }).catch(($, e, next) => next(e))

  // A call was allowed, and is about to run: its wait is over.
  on('tool.run', async ($, e, next) => {
    for (const c of rt.calls) if (c.asked && c.input.tool_use_id === e.tool_use_id) c.asked.dropped ??= '許可待ちが終わった'
    return next(e)
  }).catch(($, e, next) => next(e))

  // What is still in flight when the main turn stops: a turn that only waits
  // on it is not done. Read against the flight when the turn began, so a
  // second Stop of the same turn (a Stop hook sent it on) reads the same.
  on('classic.Stop', async ($, e, next) => {
    const turn = e.agent_id === undefined && rt.current ? rt.turns.get(rt.current) : undefined
    if (turn) {
      const now = trackFlight(turn.before, inFlight(e.background_tasks, e.session_crons), turn.own)
      rt.flight = now.flight
      turn.pending = now.pending
      turn.ended = now.ended
      turn.stop()
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    rt.working.delete(e.turnId)
    const turn = e.agentId ? null : (rt.turns.get(e.turnId) ?? null)
    if (rt.compacting === 0 && !e.isAborted) {
      void background($, rt, e.agentId ? 'agentstop' : 'stop', e.agentId ? onAgentTurn($, rt, e) : onMainTurn($, rt, e, turn))
    }
    return next(e)
  })

  on('classic.PermissionRequest', async ($, e, next) => {
    const asked = speech()
    const call = [...rt.calls].find(c => c.asked === null && isCallAsked(c.input, e.tool_name, e.tool_input))
    if (call) call.asked = asked
    void background($, rt, 'permission', onPermission($, rt, e.tool_name, asked))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('classic.Notification', async ($, e, next) => {
    void background($, rt, 'notification', onNotice($, rt, e.notification_type, rt.working.size > 0))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('classic.TaskCompleted', async ($, e, next) => {
    void background($, rt, 'task', onTask($, rt, rt.working.size > 0))
    return next(e)
  }).catch(($, e, next) => next(e))
}
