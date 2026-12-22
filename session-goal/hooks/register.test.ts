import { test, expect, mock } from 'claude-code/testing'
import { TEMPLATE, GOAL_MAX, RESUME, CAP, MAX_TURNS, PAUSE_MIN, MAX_RESTARTS, tail, backlogItem } from './register'

const START = { cwd: '/work', surface: 'terminal' as const, isInteractive: true }
const run = (command: string, args = '') => ({ command, args, origin: { kind: 'composer' as const }, presentation: { isFullscreen: false, columns: 80 } })
const sg = (args = '') => run('sg', args)
const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
const BACKLOG = '# Backlog\n- [ ] JMC-136 Fix the flaky agent-jobs test\n- [ ] JMC-137 Other item\n'

// The engine beneath the mod: chat rows, repo, BACKLOG.md, Haiku replies, dialog answers, /goal runs.
function engine(on: any, opts: { drafts?: (string | null)[]; answers?: string[]; lastReply?: string; rec?: boolean }) {
  const prompts: { model: string; effort?: string; prompt: string }[] = []
  const asked: string[] = []
  const goals: string[] = []
  const logs: string[] = []
  const reads: string[] = []
  const submitted: string[] = []
  const clock = mock.clock(on)
  const drafts = [...(opts.drafts ?? ['The flaky agent-jobs test passes 20 runs in a row'])]
  const answers = [...(opts.answers ?? ['Approve'])]
  on('command.register', ($: any, e: any) => ({ value: { command: e.name } }))
  on('session.start', ($: any, e: any) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.id', () => ({ value: 'session-1' }))
  mock.env(on, { HOME: '/home/test' })
  on('session.messages', () => ({ value: [
    { role: 'user', text: 'fix JMC-136 please', toolUses: [] },
    { role: 'assistant', text: '', toolUses: [{ name: 'Bash' }] },
    { role: 'assistant', text: 'The test races on the run ledger.', toolUses: [] },
    ...(opts.lastReply ? [{ role: 'assistant', text: opts.lastReply, toolUses: [] }] : []),
  ] }))
  on('prompt.submit', ($: any, e: any) => { submitted.push(e.text); return { text: e.text } })
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', { tool: 'Skill' }, () => ({ result: { success: true, commandName: 'session-handoff' } }))
  on('vcs.detect', () => ({ vcs: 'git', root: '/work', mainRoot: null, revision: 'abc', branch: 'main', defaultBranch: 'main', remote: null }))
  on('ui.log', ($: any, e: any) => { logs.push(String(e.text)); return { value: undefined } })
  on('fs.read', ($: any, e: any) => { reads.push(e.path); return { value: /[\\/]work[\\/]BACKLOG\.md$/.test(e.path) ? BACKLOG : opts.rec && /recording\.json$/.test(e.path) ? '{"on":true}' : '' } })
  on('model.complete', ($: any, e: any) => {
    prompts.push({ model: e.model, effort: e.effort, prompt: String(e.prompt) })
    const text = drafts.shift()
    return { value: text == null
      ? { isAnswered: false, reason: 'api-error', status: 500, error: 'api_error', usage }
      : { isAnswered: true, text, usage, model: e.model } }
  })
  on('tool.call', { tool: 'AskUserQuestion' }, ($: any, e: any) => {
    const question = e.questions[0].question
    asked.push(question)
    return { result: { questions: e.questions, answers: { [question]: answers.shift() ?? 'Cancel' } } }
  })
  on('command.run', { command: 'goal' }, ($: any, e: any) => {
    goals.push(e.args)
    return { text: '' }
  })
  return { prompts, asked, goals, logs, clock, reads, submitted }
}


test('tail keeps the newest text rows under the cap and drops empty tool rows', async () => {
  const rows = [{ role: 'user', text: 'a'.repeat(50) }, { role: 'assistant', text: '' }, { role: 'assistant', text: 'last' }]
  expect(tail(rows, 1000)).toBe(`user: ${'a'.repeat(50)}\nassistant: last`)
  expect(tail(rows, 20)).toBe('assistant: last')
})

test('backlogItem finds the named item line', async () => {
  expect(backlogItem(BACKLOG, 'fix JMC-136 please')).toBe('- [ ] JMC-136 Fix the flaky agent-jobs test')
  expect(backlogItem(BACKLOG, 'no id here')).toBe('')
})

test('Approve runs /goal with the Haiku draft plus the fixed template', async ($, on) => {
  const e = engine(on, {})
  await $.session.start(START)
  const r = await $.command.run(sg())
  await e.clock.advance(10)
  expect(e.logs).toEqual([])
  expect(e.prompts).toHaveLength(1)
  expect(e.prompts[0]!.model).toBe('haiku')
  expect(e.prompts[0]!.effort).toBe('high')
  expect(e.prompts[0]!.prompt).toContain('Backlog item: - [ ] JMC-136 Fix the flaky agent-jobs test')
  expect(e.prompts[0]!.prompt).toContain('assistant: The test races on the run ledger.')
  expect(e.goals).toEqual(['The flaky agent-jobs test passes 20 runs in a row' + TEMPLATE])
  expect(r.text).toBe('Goal set: The flaky agent-jobs test passes 20 runs in a row')
})

test('Cancel runs no /goal', async ($, on) => {
  const e = engine(on, { answers: ['Cancel'] })
  await $.session.start(START)
  const r = await $.command.run(sg())
  await e.clock.advance(10)
  expect(e.logs).toEqual([])
  expect(e.goals).toHaveLength(0)
  expect(r.text).toBe('No goal set.')
})

test('a correction under Other redrafts, then Approve sets the new draft', async ($, on) => {
  const e = engine(on, { drafts: ['first draft', 'second draft'], answers: ['also cover the retry path', 'Approve'] })
  await $.session.start(START)
  await $.command.run(sg('fix the flaky test'))
  await e.clock.advance(10)
  expect(e.logs).toEqual([])
  expect(e.prompts).toHaveLength(2)
  expect(e.prompts[1]!.prompt).toContain('Previous draft: first draft')
  expect(e.prompts[1]!.prompt).toContain('Correction: also cover the retry path')
  expect(e.goals).toEqual(['second draft' + TEMPLATE])
})

test('a Haiku failure falls back to the hint plus the template', async ($, on) => {
  const e = engine(on, { drafts: [null] })
  await $.session.start(START)
  await $.command.run(sg('ship the salary form'))
  await e.clock.advance(10)
  expect(e.logs).toEqual([])
  expect(e.asked[0]).toContain('ship the salary form')
  expect(e.goals).toEqual(['ship the salary form' + TEMPLATE])
})

test('/sg stop clears the goal', async ($, on) => {
  const e = engine(on, {})
  await $.session.start(START)
  const r = await $.command.run(sg('stop'))
  await e.clock.advance(10)
  expect(e.logs).toEqual([])
  expect(e.goals).toEqual(['clear'])
  expect(e.prompts).toHaveLength(0)
  expect(r.text).toBe('Session goal cleared.')
})

test('with a goal set, Keep leaves it and drafts nothing', async ($, on) => {
  const e = engine(on, { answers: ['Keep'] })
  await $.session.start(START)
  await $.command.run(run('goal', 'tests pass'))
  await $.command.run(sg())
  await e.clock.advance(10)
  expect(e.logs).toEqual([])
  expect(e.asked[0]).toContain('tests pass')
  expect(e.prompts).toHaveLength(0)
  expect(e.goals).toEqual(['tests pass'])
})

const PROMPT = { text: 'go with option A', origin: { kind: 'composer' as const }, attachments: [], wait: true }

test('a goal paused on a DECISION question is set again after the answer', async ($, on) => {
  const e = engine(on, { lastReply: 'DECISION: deploy now or wait for review? I recommend wait.' })
  await $.session.start(START)
  await $.command.run(sg())
  await e.clock.advance(10)
  await $.prompt.submit(PROMPT)
  await e.clock.advance(10)
  const goal = 'The flaky agent-jobs test passes 20 runs in a row' + TEMPLATE
  expect(e.goals).toEqual([goal, goal])
  expect(e.logs).toEqual([])
})

test('after /session-handoff an answer sets no goal again', async ($, on) => {
  const e = engine(on, { lastReply: 'BLOCKED: needs the API key from the user.' })
  await $.session.start(START)
  await $.command.run(sg())
  await e.clock.advance(10)
  await $.tool.call({ tool: 'Skill', skill: 'session-handoff' })
  await $.prompt.submit(PROMPT)
  await e.clock.advance(10)
  expect(e.goals).toHaveLength(1)
})

for (const command of ['session-handoff', 'aurora-core-kit:session-handoff']) {
  test(`after a typed /${command} an answer sets no goal again`, async ($, on) => {
    const e = engine(on, { lastReply: 'BLOCKED: needs the API key from the user.' })
    on('command.run', { command }, () => ({ text: '' }))
    await $.session.start(START)
    await $.command.run(sg())
    await e.clock.advance(10)
    await $.command.run(run(command))
    await $.prompt.submit(PROMPT)
    await e.clock.advance(10)
    expect(e.goals).toHaveLength(1)
  })
}

test('a plain chat reply without a DECISION or BLOCKED question sets no goal again', async ($, on) => {
  const e = engine(on, { lastReply: 'Working on the retry path now.' })
  await $.session.start(START)
  await $.command.run(sg())
  await e.clock.advance(10)
  await $.prompt.submit(PROMPT)
  await e.clock.advance(10)
  expect(e.goals).toHaveLength(1)
})

const TURN = { answer: '', durationMs: 1, turnId: 't1' }
const ABORTED = { ...TURN, isAborted: true, reason: 'aborted' as const }

test('Cancel after a stopped turn resumes the stopped work', async ($, on) => {
  const e = engine(on, { answers: ['Cancel'] })
  await $.session.start(START)
  await $.turn.complete(ABORTED)
  const r = await $.command.run(sg())
  await e.clock.advance(10)
  expect(e.logs).toEqual([])
  expect(r.text).toBe('No goal set. Resuming the work.')
  expect(e.submitted).toEqual([RESUME])
  expect(e.goals).toHaveLength(0)
  expect(e.logs).toEqual([])
  expect(r.text).toBe('No goal set. Resuming the work.')
})

test('Cancel after a finished turn, or a stopped subagent turn, resumes nothing', async ($, on) => {
  const e = engine(on, { drafts: ['a', 'b'], answers: ['Cancel', 'Cancel'] })
  await $.session.start(START)
  await $.turn.complete({ ...TURN, isAborted: false, reason: 'answer' })
  expect((await $.command.run(sg())).text).toBe('No goal set.')
  await $.turn.complete({ ...ABORTED, agentId: 'sub' })
  expect((await $.command.run(sg())).text).toBe('No goal set.')
  expect(e.submitted).toEqual([])
})

test('Approve after a stopped turn starts /goal and submits no resume prompt', async ($, on) => {
  const e = engine(on, {})
  await $.session.start(START)
  await $.turn.complete(ABORTED)
  await $.command.run(sg())
  await e.clock.advance(10)
  expect(e.submitted).toEqual([])
  expect(e.goals).toHaveLength(1)
})

test('a failed draft with no hint sets no vague goal and asks nothing', async ($, on) => {
  const e = engine(on, { drafts: [null] })
  await $.session.start(START)
  const r = await $.command.run(sg())
  await e.clock.advance(10)
  expect(e.asked).toHaveLength(0)
  expect(e.goals).toHaveLength(0)
  expect(r.text).toContain('the draft failed')
})

test('a failed redraft keeps the previous draft', async ($, on) => {
  const e = engine(on, { drafts: ['first draft', null], answers: ['add the retry path', 'Approve'] })
  await $.session.start(START)
  await $.command.run(sg())
  await e.clock.advance(10)
  expect(e.goals).toEqual(['first draft' + TEMPLATE])
})

test('the condition stays within the /goal limit of 4,000 characters', async ($, on) => {
  const e = engine(on, { drafts: ['x'.repeat(5000)] })
  await $.session.start(START)
  await $.command.run(sg())
  await e.clock.advance(10)
  expect(e.goals[0]!.length).toBe(GOAL_MAX)
  expect(e.goals[0]!.endsWith(TEMPLATE)).toBe(true)
})

test('the template asks for transcript evidence and caps each round at 10 turns', async () => {
  expect(TEMPLATE).toContain('the transcript shows the evidence')
  expect([MAX_TURNS, PAUSE_MIN, MAX_RESTARTS]).toEqual([10, 5, 3])
  expect(TEMPLATE).toContain(`after ${MAX_TURNS} turns`)
  expect(TEMPLATE).toContain(`"${CAP}:"`)
})

const CAPPED_TURN = { ...TURN, isAborted: false, reason: 'answer' as const, answer: `${CAP}: the retry path still fails.` }
const MIN = 60_000

test('a capped round starts the next round after 5 minutes, not before', async ($, on) => {
  const e = engine(on, {})
  await $.session.start(START)
  await $.command.run(sg())
  await e.clock.advance(10)
  await $.turn.complete(CAPPED_TURN)
  await e.clock.advance(PAUSE_MIN * MIN - 100)
  expect(e.goals).toHaveLength(1)
  await e.clock.advance(200)
  expect(e.goals).toHaveLength(2)
  expect(e.goals[1]).toBe(e.goals[0])
  expect(e.logs).toEqual([])
})

test('after 3 restarts a capped round waits for the user, and the reply starts it again', async ($, on) => {
  const e = engine(on, { lastReply: `${CAP}: the retry path still fails.` })
  await $.session.start(START)
  await $.command.run(sg())
  await e.clock.advance(10)
  for (let i = 0; i < MAX_RESTARTS + 1; i++) {
    await $.turn.complete(CAPPED_TURN)
    await e.clock.advance(PAUSE_MIN * MIN + 10)
  }
  expect(e.goals).toHaveLength(1 + MAX_RESTARTS)
  await $.prompt.submit(PROMPT)
  await e.clock.advance(10)
  expect(e.goals).toHaveLength(2 + MAX_RESTARTS)
  await $.turn.complete(CAPPED_TURN) // the restarts count from zero again
  await e.clock.advance(PAUSE_MIN * MIN + 10)
  expect(e.goals).toHaveLength(3 + MAX_RESTARTS)
})

test('a reply during the pause starts the round at once and cancels the timer', async ($, on) => {
  const e = engine(on, { lastReply: `${CAP}: the retry path still fails.` })
  await $.session.start(START)
  await $.command.run(sg())
  await e.clock.advance(10)
  await $.turn.complete(CAPPED_TURN)
  await $.prompt.submit(PROMPT)
  await e.clock.advance(PAUSE_MIN * MIN + 10)
  expect(e.goals).toHaveLength(2)
})

test('/sg stop during the pause starts no next round', async ($, on) => {
  const e = engine(on, {})
  await $.session.start(START)
  await $.command.run(sg())
  await e.clock.advance(10)
  await $.turn.complete(CAPPED_TURN)
  await $.command.run(sg('stop'))
  await e.clock.advance(PAUSE_MIN * MIN + 10)
  expect(e.goals.slice(1)).toEqual(['clear'])
})

test('a plain answer without the cap marker starts no next round', async ($, on) => {
  const e = engine(on, {})
  await $.session.start(START)
  await $.command.run(sg())
  await e.clock.advance(10)
  await $.turn.complete({ ...CAPPED_TURN, answer: 'Tests pass.' })
  await e.clock.advance(PAUSE_MIN * MIN + 10)
  expect(e.goals).toHaveLength(1)
})

test('/goal none clears the goal, so /sg asks no Replace question', async ($, on) => {
  const e = engine(on, {})
  await $.session.start(START)
  await $.command.run(run('goal', 'tests pass'))
  await $.command.run(run('goal', 'none'))
  await $.command.run(sg())
  await e.clock.advance(10)
  expect(e.asked[0]).toContain('Set this session goal?')
})

const BAND = {
  hasSurvey: false, isWorking: false, maxRows: 3, bodyColumns: 80,
  scroll: { offset: 0, bodyRows: 2 }, view: {},
}
const band = ($: any, surface: 'terminal' | 'desktop') => $.ui.mount({ plugin: 'session-goal', surface, component: 'AbovePrompt', props: BAND })
const SURFACES = ['terminal', 'desktop'] as const

test('no goal shows no band; Approve shows the goal and round 1 of 4 on both surfaces', async ($, on) => {
  const e = engine(on, {})
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await band($, surface)
    expect(await ui.find({ type: 'Text', text: /goal/ })).toBeUndefined()
    await ui.unmount()
  }
  await $.command.run(sg())
  await e.clock.advance(10)
  for (const surface of SURFACES) {
    const ui = await band($, surface)
    expect(await ui.find({ type: 'Text', text: /The flaky agent-jobs test passes 20 runs in a row/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /round 1 of 4/ })).toBeDefined()
    expect(await ui.find({ type: 'Button', text: 'stop goal' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /DONE-TEMPLATE|transcript shows the evidence/ })).toBeUndefined()
    await ui.unmount()
  }
  expect(e.logs).toEqual([])
})

test('while /rec is on, the band shows the round but not the goal text', async ($, on) => {
  const e = engine(on, { rec: true })
  await $.session.start(START)
  await $.command.run(sg())
  await e.clock.advance(10)
  for (const surface of SURFACES) {
    const ui = await band($, surface)
    expect(await ui.find({ type: 'Text', text: /round 1 of 4/ })).toBeDefined()
    expect(JSON.stringify(await ui.drawn())).not.toContain('flaky')
    await ui.unmount()
  }
})

test('the stop goal button clears the goal like /sg stop and hides the band', async ($, on) => {
  const e = engine(on, {})
  await $.session.start(START)
  await $.command.run(sg())
  await e.clock.advance(10)
  const ui = await band($, 'terminal')
  await ui.press({ key: 'stop-goal' })
  await e.clock.advance(10)
  expect(e.goals.at(-1)).toBe('clear')
  await ui.unmount()
  const again = await band($, 'terminal')
  expect(await again.find({ type: 'Text', text: /round/ })).toBeUndefined()
  await again.unmount()
})

test('a capped round shows the next round time, then round 2 when it starts', async ($, on) => {
  const e = engine(on, {})
  await $.session.start(START)
  await $.command.run(sg())
  await e.clock.advance(10)
  await $.turn.complete(CAPPED_TURN)
  let ui = await band($, 'desktop')
  expect(await ui.find({ type: 'Text', text: /next round at \d\d:\d\d/ })).toBeDefined()
  await ui.unmount()
  await e.clock.advance(PAUSE_MIN * MIN + 100)
  ui = await band($, 'desktop')
  expect(await ui.find({ type: 'Text', text: /round 2 of 4 · running/ })).toBeDefined()
  await ui.unmount()
})

test('a DECISION question shows waiting on you', async ($, on) => {
  const e = engine(on, {})
  await $.session.start(START)
  await $.command.run(sg())
  await e.clock.advance(10)
  await $.turn.complete({ ...TURN, isAborted: false, reason: 'answer' as const, answer: 'DECISION: deploy now or wait?' })
  const ui = await band($, 'terminal')
  expect(await ui.find({ type: 'Text', text: /waiting on you/ })).toBeDefined()
  await ui.unmount()
})

for (const end of ['handoff', 'none'] as const) {
  test(`${end === 'handoff' ? '/session-handoff' : '/goal none'} hides the band`, async ($, on) => {
    const e = engine(on, {})
    await $.session.start(START)
    await $.command.run(sg())
    await e.clock.advance(10)
    if (end === 'handoff') await $.tool.call({ tool: 'Skill', skill: 'session-handoff' })
    else await $.command.run(run('goal', 'none'))
    const ui = await band($, 'terminal')
    expect(await ui.find({ type: 'Text', text: /round/ })).toBeUndefined()
    await ui.unmount()
  })
}
