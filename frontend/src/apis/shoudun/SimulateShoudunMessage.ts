import { z } from 'zod'
import { request } from '../../api/http'
import data from '../../../../godot/data/shoudun.json'
const counts = z.record(z.string(), z.number())
const result = z.object({
  filled: counts,
  stock: counts,
  buffered: counts,
  blockedSeconds: z.number(),
  discarded: counts,
  clears: z.array(z.number()),
})
export class SimulateShoudunMessage {
  constructor(
    readonly scenario: number,
    readonly seconds: number,
  ) {}
  send() {
    const { scenario, seconds } = this
    const { groups, infinite } = data.request
    const stock =
      scenario === 6
        ? data.observedStock
        : scenario === 4 || scenario === 5
          ? Object.fromEntries(groups.flat().map((id) => [id, 90000]))
          : data.request.stock
    const supply =
      scenario === 6
        ? infinite.slice(0, 2)
        : scenario === 3
          ? infinite.filter(
              (id) => !['item_glass_bottle', 'item_copper_enr_bottle', 'item_iron_bottle'].includes(id),
            )
          : infinite
    return request('SimulateShoudunMessage', result, {
      seconds,
      stock,
      infinite: supply,
      groups,
      acid: scenario !== 1,
      water: scenario !== 2,
      autoClear: scenario !== 5,
    })
  }
}
