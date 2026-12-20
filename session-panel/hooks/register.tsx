import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren, TurnUsage } from 'claude-code'

import type { Agent, Card, Collapsed, Mod, Output, Step, Total } from '../types'
import { COLOR_DIR, PAL, POSE, card as critterCard, chatColor, critter, critterSvg, hashColor, parseColor } from './critter.mjs'

const PANE = 'session'
const TITLE = 'Session'
const steps = atom({ plugin: 'session-panel', key: 'steps' } as const, [] as Step[])
const outputs = atom({ plugin: 'session-panel', key: 'outputs' } as const, [] as Output[])
const used = atom({ plugin: 'session-panel', key: 'used' } as const, [] as string[])
const agents = atom({ plugin: 'session-panel', key: 'agents' } as const, [] as Agent[])
const totals = atom({ plugin: 'session-panel', key: 'totals' } as const, {} as Record<string, Total>)
const mods = atom({ plugin: 'session-panel', key: 'mods' } as const, [] as Mod[])
const OPEN: Collapsed = { progress: false, outputs: false, used: false, subagents: false, mods: false }
const collapsed = atom({ plugin: 'session-panel', key: 'collapsed' } as const, OPEN)

const PLAN_TOOL = 'mcp__ccd_turn__update_plan'
const WRAP_TOOL = 'mcp__ccd_turn__wrap_up'
const FILE_TOOLS: Record<string, string> = { Write: 'file_path', Edit: 'file_path', NotebookEdit: 'notebook_path' }
const WEB_TOOLS: Record<string, string> = { WebSearch: 'Web search', WebFetch: 'Web fetch' }

// Applies one update_plan call to the list, as the app's own task list does.
const applyPlan = (list: Step[], e: Record<string, unknown>): Step[] => {
  if (Array.isArray(e.items)) {
    return e.items.map(item => ({ content: String(item?.content ?? ''), status: item?.status ?? 'pending' }))
  }
  const set = (list: Step[], at: number, status: Step['status']) =>
    list.map((step, i) => (i === at ? { ...step, status } : step))
  let next = list
  if (e.advance === true) {
    next = set(next, next.findIndex(step => step.status === 'in_progress'), 'completed')
    next = set(next, next.findIndex(step => step.status === 'pending'), 'in_progress')
  }
  if (Array.isArray(e.done)) {
    for (const n of e.done) next = set(next, Number(n) - 1, 'completed')
  }
  if (typeof e.start === 'number') {
    next = next.map(step => (step.status === 'in_progress' ? { ...step, status: 'pending' as const } : step))
    next = set(next, e.start - 1, 'in_progress')
  }
  return next
}

// The chip a tool call adds to the Used card, or none.
const chipOf = (e: Record<string, unknown>): string | undefined => {
  const tool = String(e.tool)
  if (tool.startsWith('mcp__')) {
    const server = tool.split('__')[1] ?? ''
    // App plumbing (ccd_*) and id-named servers are no connector the person picked.
    return server.startsWith('ccd_') || /^[0-9a-f]{8}-/.test(server) ? undefined : server
  }
  if (tool === 'Skill' && typeof e.skill === 'string') return e.skill
  return WEB_TOOLS[tool]
}

const shortModel = (model: string) => model.replace(/^claude-/, '').replace(/-\d{8}$/, '')
const kTokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))
const duration = (ms: number) => (ms >= 60000 ? `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s` : `${Math.round(ms / 1000)}s`)

// API list prices, USD per million tokens: input, output, cache read (the claude-api skill, 2026-10-06).
// A cache write costs 1.25x input: subagents write the 5-minute cache, not the 1-hour one.
const PRICES: Record<string, [number, number, number]> = {
  'fable-5-1': [10, 50, 0.25],
  'opus-5-5': [4, 20, 0.2],
  'opus-5': [5, 25, 0.5],
  'sonnet-5-5': [2, 10, 0.2],
  'sonnet-5': [2, 10, 0.2],
  'haiku-5-5': [0.1, 0.5, 0.01],
  'haiku-4-5': [1, 5, 0.1],
}

// What one model call cost in USD; undefined for a model without a price.
const priceOf = (usage: TurnUsage) => {
  const model = shortModel(usage.model)
  const rates = PRICES[model]
  if (!rates) return undefined
  // Haiku 5.5 costs 5x for a prompt over 100K tokens.
  const prompt = usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens
  const scale = model === 'haiku-5-5' && prompt > 100000 ? 5 : 1
  const [input, output, read] = rates
  const cost = usage.input_tokens * input + usage.cache_creation_input_tokens * input * 1.25 + usage.cache_read_input_tokens * read + usage.output_tokens * output
  return (cost * scale) / 1e6
}
// A finished row's KPI as [value, label]: the tokens of all its model calls, its time and its price.
// Tokens and price only where known.
const kpis = (total: Total | undefined, ms: number): [string, string][] => [
  ...(total ? [[kTokens(total.tokens), 'tokens'] as [string, string]] : []),
  [duration(ms), ''],
  ...(typeof total?.usd === 'number' ? [[total.usd < 0.01 ? '<$0.01' : `$${total.usd.toFixed(2)}`, ''] as [string, string]] : []),
]

// A subagent's track: its critter walks from the left toward the finish line while it runs.
// A subagent has no known total, so the walk follows its time: fast at first, slower later,
// and it reaches the line only when the agent is done. SMIL moves it between redraws;
// begin="-Ns" starts each redraw as far along as the agent's time.
const TRACK_W = 320
const TRACK_H = 24
const FINISH = TRACK_W - 10
const CRITTER_H = 18
const WALK_S = 600
const WALK_AT = [0, 5, 10, 20, 40, 60, 90, 120, 180, 240, 360, 480, 600]
const along = (seconds: number) => 1 - Math.exp(-seconds / 90)
// A checkered flag on its pole, the pole at x.
const finishFlag = (x: number) =>
  `<path d="M${x} 1 V${TRACK_H - 2}" stroke="${PAL.gray}" stroke-width="1"/>` +
  [0, 1, 2].flatMap(col => [0, 1].map(row =>
    `<rect x="${x + 0.5 + col * 2.5}" y="${1 + row * 2.5}" width="2.5" height="2.5" fill="${(col + row) % 2 ? PAL.eye : '#FFFFFF'}"/>`)).join('') +
  `<rect x="${x + 0.5}" y="1" width="7.5" height="5" fill="none" stroke="${PAL.gray}" stroke-width=".5"/>`
// The critter comes first: the avatar's body color is the first fill of the drawing.
const walkSvg = (body: string, seconds: number) => {
  const one = critterSvg({ ...POSE.working, body }, CRITTER_H)
  const room = FINISH - one.width - 4
  const xs = WALK_AT.map(t => room * along(t))
  const timing = `begin="-${seconds}s" dur="${WALK_S}s" keyTimes="${WALK_AT.map(t => t / WALK_S).join(';')}" fill="freeze"`
  const walker = `<g>${one.source}<animateTransform attributeName="transform" type="translate" values="${xs.map(x => `${x.toFixed(1)} 0`).join(';')}" ${timing}/></g>`
  const ground = `<path d="M0 ${CRITTER_H + 2} H${FINISH}" stroke="${PAL.gray}" stroke-opacity=".5" stroke-dasharray="2 3"/>`
  const trail = `<rect y="${CRITTER_H + 1}" height="2" rx="1" width="0" fill="${body}" opacity=".55"><animate attributeName="width" values="${xs.map(x => (x + one.width / 2).toFixed(1)).join(';')}" ${timing}/></rect>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${TRACK_W}" height="${TRACK_H}" viewBox="0 0 ${TRACK_W} ${TRACK_H}">${walker}${ground}${trail}${finishFlag(FINISH)}</svg>`
}
// Done: the critter past the line, happy, by the flag. The flag is the track's, not the pose's.
const DONE_POSE = { ...POSE.done, acc: ['sparkle'] }
const finishSvg = (body: string) => {
  const one = critterSvg({ ...DONE_POSE, body }, CRITTER_H)
  const width = one.width + 12
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${TRACK_H}" viewBox="0 0 ${width} ${TRACK_H}"><g transform="translate(0 2)">${one.source}</g>${finishFlag(one.width + 3)}</svg>`
}
const TRACK_CELLS = 20

// This chat's color and its name: Cache Keeper's file for it, else the id's own color, as Nate's mods do.
async function chatHex($: EngineInterface): Promise<{ hex: string; name: string }> {
  const id = await $.session.id().catch(() => '')
  let color = chatColor(hashColor(id))
  try {
    const path = `${(await $.env.get('HOME')) ?? ''}${COLOR_DIR}/${id}.json`
    const picked = parseColor(await $.fs.read(path))
    if (picked !== null) color = chatColor(picked)
  } catch { /* No file: the id's own color. */ }
  return { hex: color.hex, name: color.name }
}

// A subagent's avatar shows its model family. These colors never mean a chat, so CHAT_COLORS stays out.
const familyColor = (model: string) => {
  const family = model.toLowerCase()
  return family.includes('haiku') ? PAL.teal : family.includes('sonnet') ? PAL.ice : family.includes('opus') ? '#D9677C' : family.includes('fable') ? PAL.amber : PAL.gray
}

// A mod's mark: its id picks a color by the algorithm of hashColor, over a palette of its own.
// By list order, so no two mods share a color (none of these is a chat or a model color).
const MOD_COLORS = ['#F08A5D', '#7FC8A9', '#C9A0DC', '#6C8EBF', '#D4B483', '#E07A9B', '#8AB17D', '#B5838D', '#5FB3B3', '#A3A380']
const modColor = (index: number) => MOD_COLORS[index % MOD_COLORS.length] ?? PAL.gray
// A mod's critter: working while it applies, asleep when off, waiting when this session lags the setting.
const modPose = (mod: Mod) => (mod.isBusy ? POSE.working : mod.isOn !== mod.isLoaded ? POSE.waiting : mod.isOn ? {} : POSE.idle)

const MARKETS = ['@claude-mods', '@nateherk-mods']

// The mods of the two local marketplaces: on or off in user settings, and whether this
// session has them loaded now (a loaded mod's commands carry its name). This mod is left out.
const loadMods = async ($: EngineInterface, busy?: string) => {
  const map = ((await $.settings.read({ key: 'enabledPlugins' }).catch(() => undefined)) ?? {}) as Record<string, unknown>
  const commands = await $.command.list().catch(() => [])
  const loaded = new Set(commands.map(one => (one.plugin ?? '').split('@')[0]))
  const list = Object.entries(map)
    .filter(([id]) => MARKETS.some(market => id.endsWith(market)) && !id.startsWith('session-panel@'))
    .map(([id, isOn]) => ({ id, isOn: isOn === true, isLoaded: loaded.has(id.split('@')[0] ?? ''), isBusy: id === busy }))
    .sort((a, b) => a.id.localeCompare(b.id))
  await update($, mods, () => list)
  return list
}

// The Mods switch as one drawing: a thick line that touches its knob, green on, red off.
// A pill switch: a green track with the knob right when on, a dark gray track with the knob left when off.
const switchSvg = (isOn: boolean) => {
  const track = `<rect x="1" y="1" width="38" height="20" rx="10" fill="${isOn ? '#4EBA65' : '#3A3A3C'}" stroke="${isOn ? '#3F9E54' : '#5A5A5E'}"/>`
  const knob = `<circle cx="${isOn ? 29 : 11}" cy="11" r="8" fill="#FFFFFF" filter="url(#s)"/>`
  const shadow = '<defs><filter id="s" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="1" stdDeviation="0.8" flood-opacity=".35"/></filter></defs>'
  return `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="22" viewBox="0 0 40 22">${shadow}${track}${knob}</svg>`
}

const isScratch = (path: string) => path.includes('/scratchpad/') || path.startsWith('/tmp/')

// Files a command makes count when they have one of these extensions (deliverable-dock's default list).
const DOCS = new Set(['.pdf', '.pptx', '.docx', '.xlsx', '.html', '.png', '.jpg', '.mp4', '.mov', '.zip'])
const extOf = (path: string) => {
  const name = path.split('/').pop() ?? ''
  return name.lastIndexOf('.') > 0 ? name.slice(name.lastIndexOf('.')).toLowerCase() : ''
}
// The words of a command that name a document: `out.pdf`, `--out=out.pdf`, `>out.html`.
const commandPaths = (command: string) =>
  (command.match(/"(?:\\.|[^"\\])*"|'[^']*'|[^\s]+/g) ?? [])
    .map(word => word.replace(/^["']|["']$/g, '').replace(/[;,)]$/, '').replace(/^-[^=]*=|^[<>]+/, ''))
    .filter(word => DOCS.has(extOf(word)))
const absolute = (path: string, cwd: string, home: string) => {
  const full = path.startsWith('~/') ? home + path.slice(1) : path.startsWith('/') ? path : `${cwd}/${path}`
  const parts: string[] = []
  for (const part of full.split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return '/' + parts.join('/')
}

export const register: Register = on => {
  let sessionId = ''
  let cwd = '/'
  let home = ''
  // The agent's own working files: scratch and temp files, hidden files and folders (.claude memory,
  // .git), and files named after this session (its activity log). Outputs leaves them out.
  // Below the working folder only its own part is tested: a worktree session runs inside .claude/worktrees/.
  const isOwn = (path: string) => {
    const own = path.startsWith(`${cwd}/`) ? path.slice(cwd.length) : path
    return isScratch(path) || /\/\.[^/.]/.test(own) || (sessionId !== '' && path.includes(sessionId))
  }

  on('session.start', async ($, e, next) => {
    cwd = e.cwd
    home = (await $.env.get('HOME').catch(() => undefined)) ?? ''
    try {
      await $.command.register({ name: 'session-panel', description: 'Show the Session pane', argumentHint: '[close]' })
    } catch { /* A refused registration must not stop session start. */ }
    const saved = (await $.store.get('collapsed').catch(() => undefined)) as Collapsed | undefined
    if (saved) await update($, collapsed, () => ({ ...OPEN, ...saved }))
    await loadMods($).catch(() => undefined)
    // In the terminal the pane draws inline above the prompt and takes half the screen:
    // open it there only on /session-panel. The desktop app still opens it at start.
    if (e.surface === 'terminal') return next(e)
    void $.ui.open({ id: PANE, title: TITLE }).then(opened => {
      if (!opened.isPlaced) $.ui.log(`session-panel: pane not placed: ${opened.reason}`)
    })

    return next(e)
  })

  on('command.run', { command: 'session-panel' }, async ($, e) => {
    if (e.args.trim() === 'close') {
      await $.ui.close({ id: PANE })
      return { text: 'Session pane closed.' }
    }
    // The Desktop app can hold the pane opened at session start placed but out of sight.
    // Close it and open it as asked, the order that shows it there.
    if ((await $.ui.panes()).some(pane => pane.id === PANE)) await $.ui.close({ id: PANE })
    await $.ui.open({ id: PANE, title: TITLE })

    return { text: 'Session pane opened.' }
  })

  on('tool.call', async ($, e, next) => {
    const isAgent = e.tool === 'Agent'
    if (isAgent) {
      const args = e as unknown as Record<string, unknown>
      const row: Agent = {
        id: e.tool_use_id,
        name: String(args.description || args.subagent_type || 'agent'),
        model: String(args.model ?? ''),
        ms: 0,
        startedAt: await $.clock.now(),
        isDone: false,
      }
      await update($, agents, list => [...list, row].slice(-50)).catch(() => undefined)
    }
    const startedAt = await $.clock.now()
    const ran = await next(e)
    if (isAgent) {
      // A background agent answers at once without totals; its turn.complete marks it done later.
      // totalTokens counts the last model call only, so it marks the row done and is not shown.
      const result = (ran.result ?? {}) as { agentId?: string; resolvedModel?: string; totalTokens?: number; totalDurationMs?: number }
      await update($, agents, list =>
        list.map(one =>
          one.id !== e.tool_use_id
            ? one
            : typeof result.totalTokens === 'number'
              ? { ...one, agentId: result.agentId, model: result.resolvedModel ?? one.model, ms: result.totalDurationMs ?? 0, isDone: true }
              : { ...one, agentId: result.agentId, model: result.resolvedModel ?? one.model },
        ),
      ).catch(() => undefined)
    }
    if (ran.deny !== undefined || ran.isError) return ran

    // The panel is a view: a failed update must never change the tool's result.
    try {
      const args = e as unknown as Record<string, unknown>
      if (e.tool === PLAN_TOOL && !e.agentId) {
        await update($, steps, list => applyPlan(list, args))
      } else if (e.tool === WRAP_TOOL && !e.agentId) {
        await update($, steps, list => list.map(step => ({ ...step, status: 'completed' as const })))
      }
      // Outputs lists the files made for the person: handed over, created by Write, or made by a command.
      // An edit only moves a listed file to the top.
      const record = (path: string, mayAdd: boolean) =>
        update($, outputs, list =>
          !mayAdd && !list.some(one => one.path === path)
            ? list
            : [{ path, isScratch: isScratch(path) }, ...list.filter(one => one.path !== path)].slice(0, 100),
        )
      const result = (ran.result ?? {}) as { type?: string; attachments?: { path?: string }[]; backgroundTaskId?: string }
      const key = FILE_TOOLS[String(e.tool)]
      const path = key ? args[key] : undefined
      // Read the id each time: after a /clear the session goes on under a new id with no session.start.
      if (key || e.tool === 'Bash') sessionId = await $.session.id().catch(() => sessionId)
      if (typeof path === 'string') {
        await record(path, e.tool === 'Write' && result.type === 'create' && !isOwn(path))
      }
      if (e.tool === 'SendUserFile') {
        const sent = result.attachments?.map(one => one.path) ?? []
        for (const one of sent.length > 0 ? sent : Array.isArray(args.files) ? args.files : []) {
          if (typeof one === 'string') await record(absolute(one, cwd, home), true)
        }
      }
      if (e.tool === 'Artifact' && typeof args.file_path === 'string' && (args.action ?? 'publish') === 'publish' && args.asset !== true) {
        await record(absolute(args.file_path, cwd, home), true)
      }
      if (e.tool === 'Bash' && !result.backgroundTaskId) {
        for (const word of commandPaths(String(args.command ?? ''))) {
          const one = absolute(word, cwd, home)
          if (isOwn(one)) continue
          const stat = await $.fs.stat(one).catch(() => undefined)
          if (stat?.kind === 'file' && stat.mtimeMs >= startedAt) await record(one, true)
        }
      }
      const chip = chipOf(args)
      if (chip) await update($, used, list => (list.includes(chip) ? list : [...list, chip]))
    } catch (error) {
      $.ui.log(`session-panel: ${String(error)}`)
    }

    return ran
  })

  // Each model call of a subagent adds its tokens and price. A foreground agent's calls come before
  // its tool.call learns the agent's id, so the totals are kept by id and joined when the pane draws.
  on('turn.step', async function* ($, e, next) {
    const step = yield* next(e)
    const agentId = e.agentId
    if (agentId && step.usage) {
      const usage = step.usage
      const cost = priceOf(usage)
      const tokens = usage.input_tokens + usage.output_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens
      await update($, totals, all => {
        const sum = all[agentId] ?? { tokens: 0, usd: 0 }
        return { ...all, [agentId]: { tokens: sum.tokens + tokens, usd: sum.usd === null || cost === undefined ? null : sum.usd + cost } }
      }).catch(() => undefined)
    }

    return step
  })

  // A background agent's turns end here: set its time and mark its row done.
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (!e.agentId) await loadMods($).catch(() => undefined)
    const agentId = e.agentId
    const usage = e.usage
    if (agentId) {
      const now = await $.clock.now()
      await update($, agents, list =>
        list.map(one =>
          one.agentId !== agentId || one.isDone
            ? one
            : { ...one, model: usage?.model ?? one.model, ms: now - one.startedAt, isDone: true },
        ),
      ).catch(() => undefined)
    }

    return done
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Text, Button } = elements
    const Svg = 'Svg' in elements ? elements.Svg : undefined
    const shut = await read($, collapsed)
    const now = await $.clock.now()

    const toggle = (card: Card) => async () => {
      const value = await update($, collapsed, now => ({ ...now, [card]: !now[card] }))
      await $.store.set('collapsed', value)
    }
    const open = (path: string) => async () => {
      // show_pane opens only files inside the working directory, the scratchpad or a granted folder.
      const shown = await $.mcp.call('ccd_view', 'show_pane', { pane: 'file', path }).catch(error => ({
        isError: true,
        content: [{ type: 'text', text: String(error) }],
      }))
      if (shown.isError) {
        const why = shown.content.map(block => ('text' in block ? block.text : '')).join(' ')
        $.ui.toast(`Cannot open ${path}: ${why}`)
      }
    }
    const flip = (mod: Mod) => async () => {
      const verb = mod.isOn ? 'disable' : 'enable'
      await loadMods($, mod.id)
      const ran = await $.process.run(['claude', 'plugin', verb, mod.id], { timeoutMs: 60000 }).catch(error => ({
        exitCode: 1,
        stdout: '',
        stderr: String(error),
      }))
      if (ran.exitCode !== 0) {
        await loadMods($)
        $.ui.toast(`Cannot ${verb} ${mod.id}: ${ran.stderr.trim() || ran.stdout.trim()}`)
        return
      }
      // /reload-plugins loads or unloads the mod here once the session is idle; some
      // sessions refuse it (a remote connection). Do not wait for it: while a turn runs it
      // stays queued. Watch the live state instead, then stop "applying" either way.
      void $.command.run({ command: 'reload-plugins' }).catch(() => undefined)
      const want = !mod.isOn
      let now: Mod | undefined
      for (let i = 0; i < 10; i++) {
        await $.clock.sleep(600)
        now = (await loadMods($, mod.id)).find(one => one.id === mod.id)
        if (now?.isLoaded === want) break
      }
      await loadMods($)
      $.ui.toast(
        now?.isLoaded === want
          ? `${mod.id} ${verb}d in this session.`
          : `${mod.id} ${verb}d for new sessions. Not applied here yet: this session cannot reload plugins now.`,
      )
    }
    const refresh = async () => {
      await loadMods($)
    }
    const chat = await chatHex($)
    const card = (id: Card, title: string, body: RenderChildren) => (
      <Box key={`card-${id}`} flexDirection="column" borderStyle="round" borderDimColor paddingX={1} marginBottom={1}>
        <Button key={`toggle-${id}`} plain onPress={toggle(id)}>
          <Text bold color={chat.hex}>{title}</Text> <Text dimColor>{shut[id] ? '›' : '⌄'}</Text>
        </Button>
        {!shut[id] && <Box flexDirection="column" marginTop={1}>{body}</Box>}
      </Box>
    )

    const stepList = await read($, steps)
    const fileList = await read($, outputs)
    const chipList = await read($, used)
    const agentList = await read($, agents)
    const sums = await read($, totals)
    const modList = await read($, mods)
    const tokensOf = (one: Agent) => sums[one.agentId ?? '']?.tokens ?? 0
    // The Subagents card's own KPI: the rows done, all their tokens, and the price once every row has one.
    const allUsd = agentList.map(one => sums[one.agentId ?? '']?.usd)
    const summary = `${agentList.filter(one => one.isDone).length} of ${agentList.length} done · ${kTokens(agentList.reduce((sum, one) => sum + tokensOf(one), 0))} tokens${
      allUsd.every(usd => typeof usd === 'number') ? ` · $${allUsd.reduce((sum: number, usd) => sum + (usd ?? 0), 0).toFixed(2)}` : ''
    }`
    const isGraphic = !!Svg && e.surface !== 'terminal'
    // The chat's critter shows what the task list says: a step in progress, all steps done, or neither.
    const isWorking = stepList.some(step => step.status === 'in_progress')
    const isFinished = stepList.length > 0 && stepList.every(step => step.status === 'completed')
    const state = isWorking ? 'working' : isFinished ? 'done' : 'idle'
    const pose = isWorking ? POSE.working : isFinished ? POSE.done : POSE.idle

    return (
      <Box flexDirection="column">
        <Box key="chat-header" flexDirection="column" marginBottom={1}>
          {critterCard(
            elements,
            chat.hex,
            [
              <Box key="chat-head" flexDirection="row" alignItems="center" gap={1}>
                {critter(elements, e.surface, chat.hex, pose, 28, 'chat')}
                <Box flexDirection="column" flexShrink={1}>
                  <Text bold>{`${chat.name.charAt(0).toUpperCase()}${chat.name.slice(1)} chat · ${state}`}</Text>
                  {stepList.length > 0 && (
                    <Text dimColor>{`${stepList.filter(step => step.status === 'completed').length} of ${stepList.length} steps`}</Text>
                  )}
                </Box>
              </Box>,
            ],
            1,
          )}
        </Box>
        {card(
          'progress',
          'Progress',
          stepList.length === 0 ? (
            <Text dimColor>No task list yet.</Text>
          ) : (
            stepList.map((step, i) => (
              <Box key={`step-${i}`} flexDirection="row" gap={1}>
                <Text color={step.status === 'completed' ? 'suggestion' : step.status === 'in_progress' ? 'claude' : 'inactive'}>
                  {step.status === 'completed' ? '✓' : step.status === 'in_progress' ? '●' : '○'}
                </Text>
                <Text dimColor={step.status === 'completed'} strikethrough={step.status === 'completed'}>
                  {step.content}
                </Text>
              </Box>
            ))
          ),
        )}
        {card(
          'outputs',
          'Outputs',
          fileList.length === 0 ? (
            <Text dimColor>No files made for you yet.</Text>
          ) : (
            fileList.map(file => (
              <Button key={`file-${file.path}`} plain onPress={open(file.path)}>
                <Text dimColor={file.isScratch}>{file.path.split('/').pop()}</Text>{' '}
                <Text dimColor>
                  {file.path.split('/').slice(-3, -1).join('/')}
                </Text>
              </Button>
            ))
          ),
        )}
        {card(
          'used',
          'Used',
          chipList.length === 0 ? (
            <Text dimColor>No connectors or skills used yet.</Text>
          ) : (
            <Box flexDirection="row" flexWrap="wrap" gap={1}>
              {chipList.map(chip => (
                <Box key={`chip-${chip}`} borderStyle="round" borderDimColor paddingX={1}>
                  <Text>{chip}</Text>
                </Box>
              ))}
            </Box>
          ),
        )}
        {card(
          'subagents',
          'Subagents',
          agentList.length === 0 ? (
            <Text dimColor>No subagents yet.</Text>
          ) : (
            [
              <Box key="agents-summary" marginBottom={1}>
                <Text dimColor>{summary}</Text>
              </Box>,
              ...agentList.map(one => {
                const body = familyColor(one.model)
                const seconds = Math.max(0, Math.round((now - one.startedAt) / 1000))
                const at = Math.round(along(seconds) * TRACK_CELLS)
                return (
                  <Box key={`agent-${one.id}`} flexDirection="column" marginBottom={1}>
                    <Box flexDirection="row" justifyContent="space-between" gap={1}>
                      <Box flexShrink={1}>
                        <Text wrap="truncate-end">{one.name}</Text>
                      </Box>
                      <Text dimColor>{one.model ? shortModel(one.model) : '…'}</Text>
                    </Box>
                    {one.isDone ? (
                      <Box flexDirection="row" alignItems="center" gap={2} flexWrap="wrap">
                        {Svg && isGraphic ? (
                          <Svg source={finishSvg(body)} alt={one.name} />
                        ) : (
                          <Box flexDirection="row">
                            {critter(elements, e.surface, body, DONE_POSE, CRITTER_H, one.name)}
                            <Text dimColor>┃</Text>
                          </Box>
                        )}
                        {kpis(sums[one.agentId ?? ''], one.ms).map(([value, label]) => (
                          <Box key={`kpi-${value}-${label}`} flexDirection="row" gap={1}>
                            <Text bold>{value}</Text>
                            {label !== '' && <Text dimColor>{label}</Text>}
                          </Box>
                        ))}
                      </Box>
                    ) : (
                      [
                        Svg && isGraphic ? (
                          <Svg key="track" source={walkSvg(body, seconds)} alt={one.name} />
                        ) : (
                          <Box key="track" flexDirection="row">
                            <Text dimColor>{'·'.repeat(at)}</Text>
                            {critter(elements, e.surface, body, POSE.working, CRITTER_H, one.name)}
                            <Text dimColor>{`${'·'.repeat(TRACK_CELLS - at)}┃`}</Text>
                          </Box>
                        ),
                        <Box key="status" flexDirection="row">
                          <Text dimColor>running</Text>
                          {tokensOf(one) > 0 && <Text dimColor>{` · ${kTokens(tokensOf(one))} tokens`}</Text>}
                        </Box>,
                      ]
                    )}
                  </Box>
                )
              }),
            ]
          ),
        )}
        {card(
          'mods',
          'Mods',
          modList.length === 0 ? (
            <Text dimColor>No mods from claude-mods or nateherk-mods.</Text>
          ) : (
            [
              ...modList.map((mod, index) => (
                <Box key={`row-${mod.id}`} flexDirection="row" justifyContent="space-between" gap={1}>
                  <Box flexDirection="row" gap={1} flexShrink={1} alignItems="center">
                    {critter(elements, e.surface, modColor(index), modPose(mod), 16, mod.id.split('@')[0] ?? mod.id)}
                    <Text dimColor={!mod.isOn} wrap="truncate-end">{mod.id.split('@')[0]}</Text>
                  </Box>
                  <Box flexDirection="row" alignItems="center" flexShrink={0}>
                    <Box marginRight={1}>
                      <Text dimColor>
                        {mod.isBusy ? 'applying' : mod.isOn === mod.isLoaded ? (mod.isLoaded ? 'live' : 'off') : mod.isOn ? 'not loaded here' : 'still loaded here'}
                      </Text>
                    </Box>
                    {Svg ? (
                      // A Button holds only text, so the drawing sits under a blank Button laid over it.
                      <Box position="relative" width={5}>
                        <Svg source={switchSvg(mod.isOn)} alt={mod.isOn ? 'on' : 'off'} width={40} height={22} />
                        <Box position="absolute" top={0} left={0}>
                          <Button key={`mod-${mod.id}`} plain onPress={flip(mod)} label="     " />
                        </Box>
                      </Box>
                    ) : (
                      // Where no SVG is drawn (the terminal): the line beside a knob button.
                      [
                        mod.isOn && <Text key="on-line" color="#22c55e">━━</Text>,
                        <Button key={`mod-${mod.id}`} plain onPress={flip(mod)}>
                          <Text dimColor={!mod.isOn}>●</Text>
                        </Button>,
                        !mod.isOn && <Text key="off-line" color="#ef4444">━━</Text>,
                      ]
                    )}
                  </Box>
                </Box>
              )),
              <Button key="mods-refresh" plain onPress={refresh}>
                <Text dimColor>↻ Refresh</Text>
              </Button>,
            ]
          ),
        )}
      </Box>
    )
  })
}
