// What the mod remembers while a session runs, made afresh by each register()
// call (a reload starts it over), and what each event works with (Ctx).

import type { Config } from './config'
import { NO_FLIGHT } from './decide'
import type { Flight, Origin } from './decide'
import { Gate } from './gate'
import type { Os } from './os'

// Something being said, or about to be. `dropped`: why what is left of it is
// not worth saying any more. The clip that plays already plays to its end.
export type Speech = { dropped: string | null; isLogged: boolean }

export const speech = (): Speech => ({ dropped: null, isLogged: false })

export type Runtime = {
  // What is being said of the main conversation's last turn, and that it waits
  // for input: dropped when the person asks for the next thing.
  aboutTurn: Set<Speech>
  // The tool calls under way, each with the permission request it raised: that
  // one is dropped when the call is allowed or refused.
  calls: Set<{ input: Readonly<Record<string, unknown>>; asked: Speech | null }>
  // Turns at work (idle notices wait while any runs), and main-conversation
  // /compact runs in progress (their turn ends are not read).
  working: Set<string>
  compacting: number
  // The main conversation's latest turn (see MainTurn), by turnId, which a
  // classic Stop belongs to.
  turns: Map<string, MainTurn>
  current: string | null
  // Prompts submitted since the last main turn began, with where each came
  // from: the next turn finds its own among them (decide.ts's originOf).
  submitted: Array<{ text: string; origin: Origin | undefined }>
  // The background work the main conversation's last Stop left in flight.
  flight: Flight
  os: Os | null
  // The Linux player found; one not found is not remembered, so a player
  // installed later plays without reopening the session.
  linuxPlayer: string | null
  // Said once until it changes: a broken config.json, no player.
  warnedConfig: boolean
  warnedNoPlayer: boolean
  // This session is making the phrases.
  generating: boolean
  // `setup force` waits for that to end.
  remakeWaits: boolean
  // notify.log can only be read and written back whole ($.fs cannot append):
  // lines that arrive together are written in one go.
  pendingLog: Array<{ root: string; line: string }>
  logGate: Gate
  // Clips play one at a time in a session (play.ps1 / play.sh keep sessions apart).
  playGate: Gate
  // Subagent reports arriving together pass the debounce's look-then-record
  // one at a time.
  debounceGate: Gate
}

export function createRuntime(): Runtime {
  return {
    aboutTurn: new Set(),
    calls: new Set(),
    working: new Set(),
    compacting: 0,
    turns: new Map(),
    current: null,
    submitted: [],
    flight: NO_FLIGHT,
    os: null,
    linuxPlayer: null,
    warnedConfig: false,
    warnedNoPlayer: false,
    generating: false,
    remakeWaits: false,
    pendingLog: [],
    logGate: new Gate(),
    playGate: new Gate(),
    debounceGate: new Gate(),
  }
}

// What a main turn did that its turn.complete does not say: how many tools it
// called, and what its classic Stop said of background work (shells,
// monitors, subagents, one-shot wakeups): how much the turn leaves in flight
// and waits on (`pending`, null until the Stop comes), and how much from
// before it has ended (`ended`). The Stop reads them against `own` (the person
// asked for the turn) and `before` (the flight when it began): see decide.ts's
// trackFlight. turn.complete and Stop may come in either order: `stopped`
// resolves on the Stop.
export type MainTurn = {
  tools: number
  own: boolean
  before: Flight
  pending: number | null
  ended: number
  stopped: Promise<void>
  stop: () => void
}

export function mainTurn(own: boolean, before: Flight): MainTurn {
  let stop!: () => void
  const stopped = new Promise<void>(resolve => (stop = resolve))
  return { tools: 0, own, before, pending: null, ended: 0, stopped, stop }
}

// What an event that may speak works with: the home, its settings, the OS, and
// what it says, when that can be dropped.
export type Ctx = { rt: Runtime; root: string; cfg: Config; os: Os; speech?: Speech }

// Enough to write to notify.log.
export type LogTo = Pick<Ctx, 'rt' | 'root'>
