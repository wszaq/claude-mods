// Whether a person can see this session, and the start-up work that waits for that.
// A `-p` run stays quiet. The desktop app drives the engine through the SDK, so isInteractive is false there
// and the app can connect later: a surface that is not the terminal also counts, at the start or on attach.
// A hooks module imports only files of its own plugin, so each mod has a copy. Keep the copies identical.
import type { EngineInterface } from 'claude-code'

// `isOn` starts true: a mod that loads in the middle of a session sees no session.start.
export type Live = { isOn: boolean; hasStarted: boolean }
export const newLive = (): Live => ({ isOn: true, hasStarted: false })

type Work = () => Promise<unknown>

// The work runs once for each session.start. Work that fails runs again on the next attach.
async function begin(live: Live, work: Work): Promise<void> {
  if (live.hasStarted) return
  live.hasStarted = true
  try {
    await work()
    live.isOn = true
  } catch { live.hasStarted = false }
}

// Call it from session.start, before anything that waits. It never throws.
export async function startLive($: EngineInterface, live: Live, e: { isInteractive?: boolean }, work: Work = async () => {}): Promise<void> {
  live.hasStarted = false
  const surfaces = e.isInteractive === false ? await $.session.surfaces().catch(() => []) : []
  if (live.hasStarted) return // The app connected in the meantime, and that began the work.
  live.isOn = e.isInteractive !== false || surfaces.some(surface => surface !== 'terminal')
  if (live.isOn) await begin(live, work)
}

// Call it from session.attach, with the same work. It never throws.
export async function attachLive(live: Live, e: { surface: string }, work: Work = async () => {}): Promise<void> {
  if (e.surface !== 'terminal') await begin(live, work)
}
