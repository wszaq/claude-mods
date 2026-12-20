import type { EngineInterface, Register } from 'claude-code'
// @ts-ignore: the shared critter copy is plain JavaScript (see its header)
import { COLOR_DIR, PAL, POSE, bar, card, cardsOn, chatColor, critter, hashColor, parseColor, stack } from './critter.mjs'

// /sg [hint]: Haiku drafts a goal from the recent chat, the person approves it,
// then the mod runs the built-in /goal with the draft plus the fixed done-template.
// Nothing enters the main conversation before the approval.

// The /goal evaluator reads only the transcript and runs no commands (code.claude.com/docs/en/goal),
// so each clause asks for its evidence there: the command and its output, or why it does not apply.
// /goal itself has no turn cap; rounds run 10 turns, 5 minutes apart, 3 restarts at most.
export const MAX_TURNS = 10
export const PAUSE_MIN = 5
export const MAX_RESTARTS = 3
export const CAP = 'ROUND CAP'
export const TEMPLATE =
  ' AND the transcript shows the evidence for each of these, as the command and its output:' +
  ' the check above and every other test or check of the work ran and passed;' +
  ' CI is green on the pushed commit, or the repo has no CI;' +
  " the changes are committed and pushed by the repo's version-control rules (no direct push to a deploy repo)," +
  ' and git status shows none of them uncommitted;' +
  ' the planning files are updated and the vault plan check exits 0, or the workspace has none;' +
  ' the session activity log has "## Open items" with none;' +
  ' AND THEN /session-handoff has run.' +
  ' Pause: the goal also counts as met, without the handoff, while the last message asks the user a DECISION or BLOCKED' +
  ' question that only the user can answer; the session-goal mod sets this goal again after the answer.' +
  ` Round cap: after ${MAX_TURNS} turns, the goal also counts as met when the last message starts with` +
  ` "${CAP}:" and lists what is left and what failed; the session-goal mod starts the next round of` +
  ` ${MAX_TURNS} turns after ${PAUSE_MIN} minutes, at most ${MAX_RESTARTS} times, and then waits for the user.`
/** The built-in /goal accepts a condition of 4,000 characters at most. */
export const GOAL_MAX = 4000
const SUMMARY =
  '+ fixed done-template, each shown by its command output: checks pass, CI green, committed and pushed,' +
  ' plan synced, no open items, then /session-handoff.' +
  ` Rounds of ${MAX_TURNS} turns, ${PAUSE_MIN} minutes apart, ${MAX_RESTARTS} restarts at most.` +
  ' It stops for your answer on a DECISION or BLOCKED question, or after the last round.'
export const RESUME = 'Resume the work in progress that was stopped before /sg.'

const TAIL_CHARS = 6000
const ITEM_CHARS = 800
const MAX_REDRAFTS = 3
const STOP = /^(stop|clear|off|cancel|reset|none)$/i
const PAUSE = /\b(DECISION|BLOCKED|ROUND CAP)\b/
const CAPPED = /\bROUND CAP:/

const SYSTEM =
  "You write the goal condition for Claude Code's /goal command." +
  ' Read the recent chat and the hint, then state the end state of the work in progress as one measurable condition.' +
  ' Include (1) the end state, (2) the check that proves it with its expected result, such as "npm test exits 0"' +
  ' or "the /jobs page shows the Score column", and (3) one scope limit, such as "no other test file changes".' +
  ' Name only commands, files and IDs that appear in the chat, the hint or the backlog line; do not invent them.' +
  ' Do not write a vague goal such as "fix everything" or "make it better".' +
  ' Use at most three sentences and 600 characters, in plain English.' +
  ' Do not add rules about verification, CI, commits, pushes, open items or handoff: they are added after your text.' +
  ' Output only the condition, with no preamble, quotes or list.'

export function tail(rows: ReadonlyArray<{ role: string; text: string }>, max = TAIL_CHARS): string {
  const lines: string[] = []
  let size = 0
  for (let i = rows.length - 1; i >= 0; i--) {
    const text = rows[i]!.text.trim()
    if (!text) continue
    const line = `${rows[i]!.role}: ${text}`
    if (size + line.length > max) {
      if (!lines.length) lines.push(line.slice(line.length - max))
      break
    }
    lines.unshift(line)
    size += line.length + 1
  }
  return lines.join('\n')
}

export function backlogItem(backlog: string, text: string): string {
  const id = text.match(/\b[A-Z][A-Z0-9]+-\d+\b/)?.[0]
  if (!id) return ''
  const line = backlog.split('\n').find(l => new RegExp(`\\b${id}\\b`).test(l))
  return line ? line.trim().slice(0, ITEM_CHARS) : ''
}

export function clean(text: string): string {
  return text.trim().replace(/^["'`]+|["'`]+$/g, '').replace(/\s+/g, ' ').trim()
}

const BAND_GOAL_CHARS = 90

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function hhmm(ms: number): string {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

// The chat's critter color, the same one the other mods' bands use.
async function chatHex($: EngineInterface): Promise<string> {
  try {
    const id = await $.session.id()
    try {
      const picked = parseColor(await $.fs.read(`${(await $.env.get('HOME')) ?? ''}${COLOR_DIR}/${id}.json`))
      if (picked !== null) return chatColor(picked).hex
    } catch { /* No file: the id's own color. */ }
    return chatColor(hashColor(id)).hex
  } catch { return PAL.teal }
}

// While /rec is on, the band leaves out the goal text: it comes from the chat.
async function recording($: EngineInterface): Promise<boolean> {
  try {
    return !!JSON.parse(await $.fs.read(`${(await $.env.get('HOME')) ?? ''}/.claude/mods-data/recording.json`)).on
  } catch { return false }
}

function redraw($: EngineInterface) {
  $.ui.invalidate('ui.render')
}

async function context($: EngineInterface, hint: string) {
  const cwd = await $.session.cwd()
  const rows = await $.session.messages({}).catch(() => [])
  const chat = Array.isArray(rows) ? tail(rows) : ''
  const vcs = await $.vcs.detect({ path: cwd }).catch(() => null)
  const root = vcs?.root ?? cwd
  const backlog = await $.fs.read(`${root}/BACKLOG.md`).catch(() => '')
  const item = backlogItem(typeof backlog === 'string' ? backlog : '', `${hint}\n${chat}`)
  return [
    `Repo: ${root}${vcs?.branch ? ` (branch ${vcs.branch})` : ''}`,
    item && `Backlog item: ${item}`,
    hint && `Hint from the person: ${hint}`,
    `Recent chat:\n${chat || '(empty)'}`,
  ].filter(Boolean).join('\n\n')
}

// On a failed draft: the fallback (the previous draft or the hint), never a vague default goal.
async function draft($: EngineInterface, hint: string, fallback: string): Promise<string> {
  const r = await $.model.complete({
    model: 'haiku',
    effort: 'high',
    system: SYSTEM,
    prompt: await context($, hint),
    maxTokens: 4000,
    timeoutMs: 45000,
  }).catch(() => null)
  const text = r?.isAnswered ? clean(r.text) : ''
  return text || fallback
}

// A command.run hook cannot run another command (it would wait on itself), so
// /goal runs from a timer once /sg has returned.
function goalLater($: EngineInterface, args: string) {
  $.clock.after(1, () =>
    $.command.run({ command: 'goal', args }).then(
      () => undefined,
      err => $.ui.log(`session-goal: /goal failed: ${String(err)}`),
    ))
}

export const register: Register = on => {
  let active: string | null = null // the goal set now, by /sg or by hand
  let ours: string | null = null // the goal /sg set, until /session-handoff runs
  let stopped = false // the last main-loop turn was interrupted, often to type /sg
  let restarts = 0 // automatic rounds started since /sg or the user's last reply
  let nextRound: { cancel: () => void } | null = null // the timer of the next round
  let nextAt = 0 // when the next round starts
  let shown = '' // the approved draft, without the template: the band shows it
  let waiting = false // the goal stopped on a question for the user, or on the last round cap

  const cancelRound = () => { nextRound?.cancel(); nextRound = null }
  const endGoal = () => { ours = null; active = null; cancelRound() }

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'sg',
      aliases: ['session-goal'],
      description: 'Draft a session goal from the recent chat, approve it, then start /goal (sg stop clears it)',
      argumentHint: '[hint | stop]',
    })
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    stopped = e.reason === 'aborted'
    // A round ended on its turn cap: start the next one after the pause, while restarts are left.
    if (ours && !nextRound && restarts < MAX_RESTARTS && CAPPED.test(e.answer)) {
      restarts++
      const goal = ours
      nextAt = (await $.clock.now()) + PAUSE_MIN * 60_000
      nextRound = $.clock.after(PAUSE_MIN * 60_000, () => {
        nextRound = null
        if (ours === goal) goalLater($, goal)
      })
    } else if (ours && !nextRound && PAUSE.test(e.answer)) waiting = true
    if (ours) redraw($)
    return next(e)
  }).catch(($, e, next) => next(e))

  // A /goal typed by hand counts too, so /sg asks before it replaces one.
  on('command.run', { command: 'goal' }, async ($, e, next) => {
    const args = e.args.trim()
    active = !args || STOP.test(args) ? null : args
    if (active !== ours) { ours = null; cancelRound() }
    waiting = false
    redraw($)
    return next(e)
  }).catch(($, e, next) => next(e)) // never block /goal

  // The handoff ends the goal for good: no resume after it.
  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    if (/session-handoff/.test(String((e as { skill?: unknown }).skill ?? ''))) { endGoal(); redraw($) }
    return next(e)
  }).catch(($, e, next) => next(e))
  on('command.run', { command: 'session-handoff' }, async ($, e, next) => {
    endGoal()
    redraw($)
    return next(e)
  }).catch(($, e, next) => next(e))

  // A goal paused on a question for the user, or on a round cap: the answer sets the same goal again
  // at once, with the restarts counted from zero.
  on('prompt.submit', async ($, e, next) => {
    const r = await next(e)
    if (ours && e.origin.kind === 'composer' && !e.text.trim().startsWith('/')) {
      const rows = await $.session.messages({}).catch(() => [])
      const last = Array.isArray(rows) ? [...rows].reverse().find(row => row.role === 'assistant' && row.text.trim()) : undefined
      if (last && PAUSE.test(last.text)) {
        cancelRound()
        restarts = 0
        goalLater($, ours)
      }
    }
    return r
  }).catch(($, e, next) => next(e))

  // The band above the prompt, like the other mods' cards: the goal /sg set, its round and its state.
  // The built-in /goal shows nothing of the rounds, and goal-meter shows the task plan, not these.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const below = await next(e)
    try {
      if (!ours || (e.props as { hasSurvey?: boolean })?.hasSurvey) return below
      const el = $.ui.resolve(e) as any
      const { Box, Text, Button } = el
      const hex = await chatHex($)
      const goal = (await recording($)) ? '' : clip(shown, BAND_GOAL_CHARS)
      const round = restarts + 1
      const rounds = MAX_RESTARTS + 1
      const state = nextRound ? `next round at ${hhmm(nextAt)}` : waiting ? 'waiting on you' : 'running'
      const tone = nextRound ? 'warning' : waiting ? 'claude' : 'suggestion'
      const status = `round ${round} of ${rounds} · ${state}`
      const stop = Button({ key: 'stop-goal', label: 'stop goal', hotkey: 'q', plain: true, onPress: () => { endGoal(); goalLater($, 'clear'); redraw($) } })
      const pose = waiting || nextRound ? POSE.waiting : POSE.working
      if (!cardsOn(e, el)) {
        const left = Box({ flexDirection: 'row', flexShrink: 1, children: [Text({ wrap: 'truncate-end', children: [
          Text({ color: hex, bold: true, children: ['goal '] }),
          Text({ children: [goal] }),
          Text({ color: tone, children: [` │ ${status}`] }),
        ] })] })
        const row = Box({ flexDirection: 'row', justifyContent: 'space-between', width: '100%', columnGap: 2, children: [
          Box({ flexDirection: 'row', columnGap: 1, flexShrink: 1, children: [critter(el, e.surface, hex, pose, 20, 'session goal'), left] }),
          Box({ flexDirection: 'row', flexShrink: 0, children: [stop] }),
        ] })
        return stack(el, row, below, false)
      }
      // One bar segment a round: the rounds done, the round now (pulsing while it runs), the rounds left.
      const segs = Array.from({ length: rounds }, (_, i) =>
        i < restarts ? { weight: 1, color: 'suggestion', hex: PAL.green }
          : i === restarts ? { weight: 1, color: tone, hex: nextRound ? PAL.amber : PAL.green, pulse: !waiting && !nextRound }
            : { weight: 1 })
      const mine = card(el, hex, [
        Box({ flexDirection: 'row', columnGap: 1, alignItems: 'center', children: [
          critter(el, e.surface, hex, pose, 20, 'session goal'),
          Text({ color: hex, bold: true, children: ['session goal'] }),
          Text({ color: tone, children: [status] }),
        ] }),
        bar(el, e.surface, segs, 24, 1),
        ...(goal ? [Text({ dimColor: true, children: [goal] })] : []),
        Box({ flexDirection: 'row', children: [stop] }),
      ], 1)
      return stack(el, mine, below, true)
    } catch { return below }
  })

  on('command.run', { command: 'sg' }, async ($, e) => {
    const hint = e.args.trim()
    const ask = (question: string, options: string[]) =>
      $.ui.ask(question, { options, header: 'Goal' }).catch(() => 'Cancel')
    // /sg typed after a stop: an exit without a new goal resumes the stopped work.
    // A command.run hook cannot submit a prompt (it would wait on itself), so a timer does it
    // once /sg has returned; the dialog answer just given backs its consent for ten seconds.
    const resume = (text: string) => {
      if (!stopped) return { text }
      stopped = false
      $.clock.after(1, () =>
        $.prompt.submit({ text: RESUME, consent: 'Answered the /sg dialog' }).then(
          () => undefined,
          err => $.ui.log(`session-goal: resume failed: ${String(err)}`),
        ))
      return { text: `${text} Resuming the work.` }
    }

    if (STOP.test(hint)) {
      endGoal()
      goalLater($, 'clear')
      redraw($)
      return { text: 'Session goal cleared.' }
    }
    if (active && (await ask(`A goal is already set:\n\n${active}\n\nReplace it?`, ['Replace', 'Keep'])) !== 'Replace') {
      return resume('Kept the current goal.')
    }

    let goal = await draft($, hint, hint)
    if (!goal) return resume('No goal set: the draft failed. Run /sg <hint> with the end state and its check.')
    for (let round = 0; ; round++) {
      const answer = await ask(
        `Set this session goal? (Type a correction under Other to redraft.)\n\n${goal}\n\n${SUMMARY}`,
        ['Approve', 'Cancel'],
      )
      if (answer === 'Approve') break
      if (answer === 'Cancel' || round >= MAX_REDRAFTS) return resume('No goal set.')
      goal = await draft($, `${hint ? `${hint}\n` : ''}Previous draft: ${goal}\nCorrection: ${answer}`, goal)
    }

    goal = goal.slice(0, GOAL_MAX - TEMPLATE.length)
    const condition = goal + TEMPLATE
    stopped = false // /goal starts its own turn
    cancelRound()
    restarts = 0
    active = ours = condition
    shown = goal
    waiting = false
    redraw($)
    goalLater($, condition)
    return { text: `Goal set: ${goal}` }
  })
}
