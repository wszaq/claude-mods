import { test, expect, mock } from 'claude-code/testing'
import { band } from './band'
import { attachLive, newLive, startLive } from './live'
import { countOpenItems, parseGit, parseLsof, parseSs } from './register'

const BAND = {
  hasSurvey: false, isWorking: false, maxRows: 3, bodyColumns: 80,
  scroll: { offset: 0, bodyRows: 2 }, view: {},
}
const PANE = {
  title: 'close-gate', isFocused: true, bodyColumns: 80, placement: 'inline',
  scroll: { bodyRows: 20, offset: 0 }, view: {},
} as const

// A test sets these to hold session start inside its command.register call and to learn that it got there.
let hold: Promise<void> | undefined
let reached: (() => void) | undefined
let statuses = 0
let refuse = false

function base(on: Parameters<typeof mock.clock>[0]) {
  hold = undefined
  reached = undefined
  statuses = 0
  refuse = false
  on('tool.register', ($, e) => ({ value: { tool: `mcp__close-gate__${e.name}` } }))
  on('command.register', async ($, e) => { if (refuse) throw new Error('a built-in name'); reached?.(); await hold; return { value: { command: e.name } } })
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => $.ui.resolve(e).Text({ children: 'MARKER' }))
  on('prompt.submit', ($, e) => ({ text: e.text, context: e.context }))
}

function world(on: Parameters<typeof mock.clock>[0], status: string | (() => string), items = '', claim = 'working', lsof = () => 'COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME\n') {
  base(on)
  const clock = mock.clock(on, { now: 40000 })
  mock.env(on, { HOME: '/home/test' })
  on('session.root', () => ({ value: '/repo' }))
  on('session.id', () => ({ value: 'session-1' }))
  on('process.run', ($, e) => {
    const command = e.argv[0]
    if (command === 'git' && e.argv.includes('status')) statuses++
    const stdout = command === 'uname' ? 'Linux\n'
      : command === 'git' && e.argv.includes('status') ? (typeof status === 'string' ? status : status())
      : command === 'git' ? 'worktree /repo\n\n'
      : command === 'lsof' ? lsof()
      : ''
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.read', ($, e) => ({ value: e.path.endsWith('.md') ? items : e.path.includes('/chat-colors/') ? '{"color":1}' : JSON.stringify({ claim }) }))
  return clock
}

test('all-clear band leaves only MARKER on terminal and desktop', async ($, on) => {
  const clock = world(on, '## main\n')
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect((await $.tool.call({ tool: 'mcp__close-gate__running_state' })).result).toContain('ready to close')
  expect((await $.command.run({ command: 'closeok', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })).text).toContain('ready to close')
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'close-gate', surface, component: 'AbovePrompt', props: BAND })
    expect((await ui.drawn()).type).toBe('Text')
    expect(await ui.find({ type: 'Text', text: 'MARKER' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /close-gate/ })).toBeUndefined()
    await ui.redraw({ ...BAND, hasSurvey: true })
    expect(await ui.find({ type: 'Text', text: /close-gate/ })).toBeUndefined()
    await ui.unmount()
  }
})

for (const skill of ['session-handoff', 'aurora-core-kit:session-handoff']) {
  test(`${skill} gets the hint to call the facts tool`, async ($, on) => {
    const clock = world(on, '## main\n')
    on('skill.prompt', { skill }, ($, e) => ({ text: e.text }))
    await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
    await clock.settle()
    const { text } = await $.skill.prompt({ skill, text: 'BODY' } as any)
    expect(text).toContain('BODY')
    expect(text).toContain('running_state')
  })
}

test('band shows changed, unpushed and open items', async ($, on) => {
  const clock = world(on, '## main...origin/main [ahead 2]\n M a\n?? b\n', '- [ ] one\n- [ ] two\n')
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await clock.settle()
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'close-gate', surface, component: 'AbovePrompt', props: BAND })
    expect(await ui.find({ type: 'Text', text: /2 changed · 2 unpushed · open items 2/ })).toBeDefined()
    const hex = '#E2B33A' // the yellow chat: Cache Keeper's file says color 1
    if (surface === 'desktop') expect(String((await ui.find({ type: 'Svg' }))?.props.source)).toContain(hex)
    else expect((await ui.find({ type: 'Text', text: '▐' }))?.props.color).toBe(hex)
    expect(await ui.find({ type: 'Text', text: 'MARKER' })).toBeDefined()
    await ui.unmount()
  }
})

test('Dismiss has hotkey x, tips has hotkey c, and Dismiss removes only the close band', async ($, on) => {
  const clock = world(on, '## main\n M a\n')
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const ui = await $.ui.mount({ plugin: 'close-gate', surface: 'terminal', component: 'AbovePrompt', props: BAND })
  expect(JSON.stringify(await ui.drawn())).toContain('"hotkey":"x"')
  expect(JSON.stringify(await ui.drawn())).toContain('"hotkey":"c"')
  await ui.press({ key: 'dismiss' })
  expect(await ui.find({ type: 'Text', text: /close-gate/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'MARKER' })).toBeDefined()
})

test('Dismiss keeps the band hidden until a new or returning kind of fact shows', async ($, on) => {
  let status = '## main\n M a\n'
  let lsof = 'COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME\n'
  const clock = world(on, () => status, '', 'working', () => lsof)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const ui = await $.ui.mount({ plugin: 'close-gate', surface: 'terminal', component: 'AbovePrompt', props: BAND })
  await ui.press({ key: 'dismiss' })
  expect(await ui.find({ type: 'Text', text: /close-gate/ })).toBeUndefined()

  // A changed count is the same kind: the band stays hidden.
  status = '## main\n M a\n M b\n'
  await clock.advance(60000)
  expect(await ui.find({ type: 'Text', text: /close-gate/ })).toBeUndefined()

  // A new kind shows the band with only that kind.
  lsof += 'node 100 me 20u IPv4 1 0t0 TCP *:3000 (LISTEN)\n'
  await clock.advance(60000)
  expect(await ui.find({ type: 'Text', text: /close-gate: port node:3000 · / })).toBeDefined()
  await ui.press({ key: 'dismiss' })
  expect(await ui.find({ type: 'Text', text: /close-gate/ })).toBeUndefined()

  // The facts still carry every kind for the model.
  expect((await $.tool.call({ tool: 'mcp__close-gate__running_state' })).result).toContain('2 changed')
  const close = await $.prompt.submit({ text: 'are we done?', wait: false, origin: { kind: 'composer' } })
  expect(close.text).toContain('Git: 2 changed')
  expect(close.text).toContain('Dev ports: node:3000')

  // A kind that clears and comes back shows again.
  status = '## main\n'
  await clock.advance(60000)
  status = '## main\n M c\n'
  await clock.advance(60000)
  expect(await ui.find({ type: 'Text', text: /close-gate: 1 changed · / })).toBeDefined()
  await ui.unmount()
})

test('tips button and /closeok tips open the pane with tips and facts', async ($, on) => {
  const clock = world(on, '## main...origin/main [ahead 2]\n M a\n', '- [ ] one\n')
  mock.store(on)
  const opened: string[] = []
  on('ui.open', ($, e) => { opened.push(e.id); return { value: { isPlaced: true } } })
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await clock.settle()
  for (const surface of ['terminal', 'desktop'] as const) {
    const band = await $.ui.mount({ plugin: 'close-gate', surface, component: 'AbovePrompt', props: BAND })
    expect(await band.find({ type: 'Button', text: 'tips' })).toBeDefined()
    await band.press({ key: 'tips' })
    const pane = await $.ui.mount({ plugin: 'close-gate', surface, component: 'Pane', requestId: 'close-gate', props: PANE })
    expect(await pane.find({ type: 'Text', text: 'Push the commits, or open a PR in a deploy repo.' })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /Git: 1 changed, 2 unpushed/ })).toBeDefined()
    expect((await pane.find({ type: 'Text', text: /^●$/ }))?.props.color).toBe('warning')
    await pane.press({ key: 'toggle-tips' })
    expect(await pane.find({ type: 'Text', text: 'Commit or stash the changes.' })).toBeUndefined()
    expect(await pane.find({ type: 'Text', text: /Git: 1 changed/ })).toBeDefined()
    await pane.press({ key: 'toggle-tips' })
    expect(await pane.find({ type: 'Text', text: 'Commit or stash the changes.' })).toBeDefined()
    await band.unmount()
    await pane.unmount()
  }
  const run = (args: string) => $.command.run({ command: 'closeok', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  expect((await run('tips')).text).toBe('close-gate pane opened.')
  expect(opened).toEqual(['close-gate', 'close-gate', 'close-gate'])
  expect((await run('dismiss')).text).toContain('dismissed')
  const band = await $.ui.mount({ plugin: 'close-gate', surface: 'terminal', component: 'AbovePrompt', props: BAND })
  expect(await band.find({ type: 'Text', text: /close-gate/ })).toBeUndefined()
  expect((await run('')).text).toContain('Git: 1 changed, 2 unpushed')
  expect((await run('nope')).text).toBe('Usage: /closeok [tips|dismiss]')
})

test('pane draws before collection', async ($, on) => {
  base(on)
  for (const surface of ['terminal', 'desktop'] as const) {
    const pane = await $.ui.mount({ plugin: 'close-gate', surface, component: 'Pane', requestId: 'close-gate', props: PANE })
    expect(await pane.find({ type: 'Text', text: 'No facts yet.' })).toBeDefined()
    await pane.unmount()
  }
})

test('pane says ready to close when nothing is left', async ($, on) => {
  const clock = world(on, '## main\n')
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const pane = await $.ui.mount({ plugin: 'close-gate', surface: 'desktop', component: 'Pane', requestId: 'close-gate', props: PANE })
  expect(await pane.find({ type: 'Text', text: /Ready to close/ })).toBeDefined()
})

test('footer shows the count to close until it is dismissed', async ($, on) => {
  const clock = world(on, '## main\n M a\n')
  on('ui.render', { component: 'SessionMode' }, ($, e) => $.ui.resolve(e).Text({ children: (e.props.modes as string[]).join(' | ') }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const footer = () => $.ui.mount({ plugin: 'close-gate', surface: 'terminal', component: 'SessionMode', props: { modes: ['plan'] } })
  expect(await (await footer()).find({ type: 'Text', text: 'plan | 1 to close · /closeok tips' })).toBeDefined()
  await $.command.run({ command: 'closeok', args: 'dismiss', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  expect(await (await footer()).find({ type: 'Text', text: 'plan' })).toBeDefined()
})

test('band falls through before collection', async ($, on) => {
  base(on)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'close-gate', surface, component: 'AbovePrompt', props: BAND })
    expect(await ui.find({ type: 'Text', text: /close-gate/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('running_state tool returns cached facts', async ($, on) => {
  const clock = world(on, '## main...origin/main [ahead 2]\n M a\n', '- [ ] one\n')
  await $.session.start({ cwd: '/repo', surface: null, isInteractive: true })
  await clock.settle()
  const answer = await $.tool.call({ tool: 'mcp__close-gate__running_state' })
  expect(answer.result).toContain('1 changed, 2 unpushed')
  expect(answer.result).toContain('Open items: 1')
})

test('close prompt gets facts and unrelated prompt stays unchanged', async ($, on) => {
  const clock = world(on, '## main\n')
  await $.session.start({ cwd: '/repo', surface: null, isInteractive: true })
  await clock.settle()
  const close = await $.prompt.submit({ text: 'are we done?', wait: false, origin: { kind: 'composer' } })
  expect(close.text).toContain('\n\n[close-gate facts, 0s old]')
  const other = await $.prompt.submit({ text: 'fix the bug', wait: false, origin: { kind: 'composer' } })
  expect(other.context).toBeUndefined()
  expect(other.text).toBe('fix the bug')
})

test('close prompt keeps all five fact lines', async ($, on) => {
  const claim = 'Working on the close check. '.repeat(9)
  const clock = world(on, '## main...origin/main [ahead 2, behind 1]\n M a\n', '- [ ] finish review\n', claim)
  await $.session.start({ cwd: '/repo', surface: null, isInteractive: true })
  await clock.settle()
  const close = await $.prompt.submit({ text: 'are we done?', wait: false, origin: { kind: 'composer' } })
  const output = close.text ?? ''
  const block = output.slice(output.indexOf('[close-gate facts, '))
  expect(block).toContain('Git: 1 changed, 2 unpushed, 1 behind, 0 extra worktrees')
  expect(block).toContain('Dev ports: none')
  expect(block).toContain(`Claim: ${claim}`)
  expect(block).toContain('Open items: 1')
  expect(block).toContain('Age: 0s ago')
  expect(block.length <= 1200).toBe(true)
})

test('close prompt caps long facts at a line boundary', async ($, on) => {
  const clock = world(on, '## main\n', '', 'C'.repeat(1300))
  await $.session.start({ cwd: '/repo', surface: null, isInteractive: true })
  await clock.settle()
  const close = await $.prompt.submit({ text: 'are we done?', wait: false, origin: { kind: 'composer' } })
  const output = close.text ?? ''
  const block = output.slice(output.indexOf('[close-gate facts, '))
  expect(block.length <= 1200).toBe(true)
  expect(block.endsWith('Dev ports: none')).toBe(true)
  expect(block.includes('Claim:')).toBe(false)
})

test('headless session does not collect or rewrite a close prompt', async ($, on) => {
  base(on)
  const clock = mock.clock(on, { now: 40000 })
  let runs = 0
  on('process.run', () => { runs++; throw new Error('unexpected process') })
  await $.session.start({ cwd: '/repo', surface: null, isInteractive: false })
  await clock.advance(60000)
  expect(runs).toBe(0)
  const prompt = await $.prompt.submit({ text: 'are we done?', wait: false, origin: { kind: 'composer' } })
  expect(prompt.text).toBe('are we done?')
})

test('desktop attach after a headless start collects facts and adds them to a close prompt', async ($, on) => {
  const clock = world(on, '## main\n M a\n')
  on('session.attach', ($, e) => ({ clientId: e.clientId }))
  await $.session.start({ cwd: '/repo', surface: null, isInteractive: false })
  await clock.settle()
  const before = await $.prompt.submit({ text: 'are we done?', wait: false, origin: { kind: 'composer' } })
  expect(before.text).toBe('are we done?')
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  await clock.settle()
  const after = await $.prompt.submit({ text: 'are we done?', wait: false, origin: { kind: 'composer' } })
  expect(after.text).toContain('\n\n[close-gate facts, 0s old]')
  expect(after.text).toContain('Git: 1 changed')
})

test('an attach during a headless start collects once', async ($, on) => {
  const clock = world(on, '## main\n M a\n')
  on('session.attach', ($, e) => ({ clientId: e.clientId }))
  let release = () => {}
  hold = new Promise<void>(resolve => { release = resolve })
  const inside = new Promise<void>(resolve => { reached = resolve })
  const starting = $.session.start({ cwd: '/repo', surface: null, isInteractive: false })
  await inside
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  release()
  await starting
  await clock.settle()
  expect(statuses).toBe(1)
  const close = await $.prompt.submit({ text: 'are we done?', wait: false, origin: { kind: 'composer' } })
  expect(close.text).toContain('Git: 1 changed')
})

test('a headless start with the desktop already attached collects facts', async ($, on) => {
  const clock = world(on, '## main\n M a\n')
  on('session.surfaces', () => ({ value: ['desktop'] }))
  await $.session.start({ cwd: '/repo', surface: null, isInteractive: false })
  await clock.settle()
  const close = await $.prompt.submit({ text: 'are we done?', wait: false, origin: { kind: 'composer' } })
  expect(close.text).toContain('Git: 1 changed')
})

test('parsers count git files, ports and open items', () => {
  expect(parseGit('## main...origin/main [ahead 2, behind 1]\n M a\nA  b\n?? c\n')).toEqual({ changed: 3, ahead: 2, behind: 1 })
  expect(parseLsof('COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME\nnode 100 me 20u IPv4 1 0t0 TCP *:3000 (LISTEN)\npython3 2 me 3u IPv6 2 0t0 TCP [::1]:8000 (LISTEN)\nChrome 3 me 4u IPv4 3 0t0 TCP *:9000 (LISTEN)\n')).toEqual(['node:3000', 'python3:8000'])
  expect(parseSs('LISTEN 0 128 0.0.0.0:3000 0.0.0.0:* users:(("node",pid=1,fd=9))\n')).toEqual(['node:3000'])
  expect(countOpenItems('- [ ] one\n- [x] done\n - [ ] nested\n- [ ] two\n')).toBe(2)
})

// Claude Code refuses a mod that registers a built-in's name: session start must still go on and collect.
test('session start still collects when command.register is refused', async ($, on) => {
  const clock = world(on, '## main\n M a\n')
  refuse = true
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect(statuses > 0).toBe(true)
})

// The shared band module, called directly: only `$.ui.resolve` is needed before the band draws.
const drawOnce = async (props: { hasSurvey?: boolean }, draw: () => Promise<null>) => {
  const beneath = { type: 'Text', props: {}, children: ['MARKER'] } as any
  let calls = 0
  const engine = { ui: { resolve: () => ({}) } } as any
  const drawn = await band(engine, { surface: 'terminal', props } as any, async () => { calls++; return beneath }, draw)
  return { kept: drawn === beneath, calls }
}

test('an error while a band draws keeps what is beneath it, drawn once', async () => {
  expect(await drawOnce({}, async () => { throw new Error('no clock') })).toEqual({ kept: true, calls: 1 })
})

test('a survey hides the band without drawing it', async () => {
  let draws = 0
  expect(await drawOnce({ hasSurvey: true }, async () => { draws++; return null })).toEqual({ kept: true, calls: 1 })
  expect(draws).toBe(0)
})

// The shared live session module, called directly: only `$.session.surfaces` is needed.
const engineWith = (surfaces: () => Promise<string[]>) => ({ session: { surfaces } }) as any

test('start-up work that fails runs again on the next attach, then no more', async () => {
  const live = newLive()
  let runs = 0
  const work = async () => { runs++; if (runs === 1) throw new Error('not yet') }
  await startLive(engineWith(async () => []), live, { isInteractive: false }, work)
  expect([runs, live.isOn]).toEqual([0, false])
  await attachLive(live, { surface: 'desktop' }, work)
  expect([runs, live.isOn]).toEqual([1, false])
  await attachLive(live, { surface: 'desktop' }, work)
  await attachLive(live, { surface: 'desktop' }, work)
  expect([runs, live.isOn]).toEqual([2, true])
})

test('an attach while session start asks for the surfaces begins the work once', async () => {
  const live = newLive()
  let runs = 0
  const work = async () => { runs++ }
  await startLive(engineWith(async () => { await attachLive(live, { surface: 'desktop' }, work); return ['desktop'] }), live, { isInteractive: false }, work)
  expect([runs, live.isOn]).toEqual([1, true])
})
