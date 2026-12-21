// The chat's color: Cache Keeper's file for the session, else the color its id hashes to, as Nate's mods do.
// A hooks module imports only files of its own plugin, so each mod has a copy. Keep the copies identical.
import type { EngineInterface } from 'claude-code'
// @ts-ignore: the shared critter copy is plain JavaScript (see its header)
import { COLOR_DIR, chatColor, hashColor, parseColor } from './critter.mjs'

// The color index of one session, by its full id.
export async function colorOf($: EngineInterface, id: string): Promise<number> {
  try {
    const picked: number | null = parseColor(await $.fs.read(`${(await $.env.get('HOME')) ?? ''}${COLOR_DIR}/${id}.json`))
    if (picked !== null) return picked
  } catch { /* No file: the id's own color. */ }
  return hashColor(id)
}

// This chat's color and its name. Read the id each time: a /clear gives the chat a new one.
export async function thisChat($: EngineInterface): Promise<{ hex: string; name: string }> {
  const { hex, name } = chatColor(await colorOf($, await $.session.id().catch(() => '')))
  return { hex, name }
}
