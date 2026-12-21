// The band above the prompt and the note in the footer, for every mod that draws one.
// A hooks module imports only files of its own plugin, so each mod has a copy. Keep the copies identical.
import type { Elements, EngineInterface, RenderChildren, RenderElement } from 'claude-code'
import { thisChat } from './chat'
// @ts-ignore: the shared critter copy is plain JavaScript (see its header)
import { card as critterCard, cardsOn, critter, stack } from './critter.mjs'

export type Kit = Elements['terminal']
type BandEvent = Parameters<EngineInterface['ui']['resolve']>[0] & { props: { hasSurvey?: boolean } }

// One line in a card with this chat's critter: `id` names it, `pose` is a POSE of critter.mjs.
export type Row = { id: string; pose: object; label: RenderChildren; buttons?: RenderChildren }

// Draws this mod's band over what the plugins beneath it drew. `draw` answers the band, or null for none:
// a Row, or an element of its own. A survey hides the band. An error in `draw` leaves the prompt as it was.
export async function band<E extends BandEvent>(
  $: EngineInterface,
  e: E,
  next: (e: E) => Promise<RenderElement>,
  draw: (kit: Kit) => Promise<Row | { own: RenderElement } | null>,
): Promise<RenderElement> {
  const below = await next(e)
  if (e.props.hasSurvey) return below
  try {
    const kit = $.ui.resolve(e) as Kit
    const mine = await draw(kit)
    if (!mine) return below
    const wide: boolean = cardsOn(e, kit)
    if ('own' in mine) return stack(kit, mine.own, below, wide)
    const { hex } = await thisChat($)
    const { Box } = kit
    const line = (
      <Box key={mine.id} columnGap={2}>
        {critter(kit, e.surface, hex, mine.pose, 20, mine.id)}
        {mine.label}
        {mine.buttons && <Box flexShrink={0} columnGap={2}>{mine.buttons}</Box>}
      </Box>
    )
    return stack(kit, critterCard(kit, hex, [line], 1), below, wide)
  } catch { return below }
}

// The footer event with one more note after the notes that are there.
export function withNote<E extends { props: { modes?: unknown } }>(e: E, note: string): E {
  const modes = Array.isArray(e.props.modes) ? e.props.modes : []
  return { ...e, props: { ...e.props, modes: [...modes, note] } }
}
