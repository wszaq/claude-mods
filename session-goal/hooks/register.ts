import type { EngineInterface, Register } from 'claude-code'

// /sg [hint]: Haiku drafts a goal from the recent chat, the person approves it,
// then the mod runs the built-in /goal with the draft plus the fixed done-template.
// Nothing enters the main conversation before the approval.

export const TEMPLATE =
  ' AND the work is verified by a test or check that ran, with its output shown;' +
  ' CI is green on the pushed commit where the repo has CI;' +
  " the changes are committed and pushed by the repo's version-control rules (no direct push to a deploy repo);" +
  ' the planning files are updated and the vault plan check exits 0 where the workspace has one;' +
  ' the session activity log has "## Open items" with none;' +
  ' AND THEN /session-handoff has run.' +
  ' Pause: the goal also counts as met, without the handoff, while the last message asks Adam a DECISION or BLOCKED' +
  ' question that only he can answer; the session-goal mod sets this goal again after his answer.'

const TAIL_CHARS = 6000
const ITEM_CHARS = 800
const MAX_REDRAFTS = 3
const STOP = /^(stop|clear|off|cancel)$/i
const PAUSE = /\b(DECISION|BLOCKED)\b/

const SYSTEM =
  "You write the goal condition for Claude Code's /goal command." +
  ' Read the recent chat and the hint, then state the end state of the work in progress as one checkable condition:' +
  ' name the concrete files, tests, commands or backlog item that prove it.' +
  ' Use one or two sentences, 400 characters at most, in plain English.' +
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

async function draft($: EngineInterface, hint: string): Promise<string> {
  const fallback = hint || 'Finish the work in progress in this session'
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

  const handoffRan = () => { ours = null; active = null }

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'sg',
      aliases: ['session-goal'],
      description: 'Draft a session goal from the recent chat, approve it, then start /goal (sg stop clears it)',
      argumentHint: '[hint | stop]',
    })
    return next(e)
  })

  // A /goal typed by hand counts too, so /sg asks before it replaces one.
  on('command.run', { command: 'goal' }, async ($, e, next) => {
    const args = e.args.trim()
    active = !args || STOP.test(args) ? null : args
    if (active !== ours) ours = null
    return next(e)
  }).catch(($, e, next) => next(e)) // never block /goal

  // The handoff ends the goal for good: no resume after it.
  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    if (/session-handoff/.test(String((e as { skill?: unknown }).skill ?? ''))) handoffRan()
    return next(e)
  }).catch(($, e, next) => next(e))
  on('command.run', { command: 'session-handoff' }, async ($, e, next) => {
    handoffRan()
    return next(e)
  }).catch(($, e, next) => next(e))

  // A goal paused on a question for Adam: his answer sets the same goal again.
  on('prompt.submit', async ($, e, next) => {
    const r = await next(e)
    if (ours && e.origin.kind === 'composer' && !e.text.trim().startsWith('/')) {
      const rows = await $.session.messages({}).catch(() => [])
      const last = Array.isArray(rows) ? [...rows].reverse().find(row => row.role === 'assistant' && row.text.trim()) : undefined
      if (last && PAUSE.test(last.text)) goalLater($, ours)
    }
    return r
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'sg' }, async ($, e) => {
    const hint = e.args.trim()
    const ask = (question: string, options: string[]) =>
      $.ui.ask(question, { options, header: 'Goal' }).catch(() => 'Cancel')

    if (STOP.test(hint)) {
      ours = active = null
      goalLater($, 'clear')
      return { text: 'Session goal cleared.' }
    }
    if (active && (await ask(`A goal is already set:\n\n${active}\n\nReplace it?`, ['Replace', 'Keep'])) !== 'Replace') {
      return { text: 'Kept the current goal.' }
    }

    let goal = await draft($, hint)
    for (let round = 0; ; round++) {
      const answer = await ask(
        `Set this session goal? (Type a correction under Other to redraft.)\n\n${goal}\n\n+ fixed done-template: verified, CI green, committed and pushed, plan synced, no open items, then /session-handoff.`,
        ['Approve', 'Cancel'],
      )
      if (answer === 'Approve') break
      if (answer === 'Cancel' || round >= MAX_REDRAFTS) return { text: 'No goal set.' }
      goal = await draft($, `${hint ? `${hint}\n` : ''}Previous draft: ${goal}\nCorrection: ${answer}`)
    }

    const condition = goal + TEMPLATE
    active = ours = condition
    goalLater($, condition)
    return { text: `Goal set: ${goal}` }
  })
}
