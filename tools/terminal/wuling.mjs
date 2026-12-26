import { combine, edges, feed, machine, rotate, row } from './layout.mjs'
import {
  box,
  byOutput,
  cleaner,
  copper,
  copperPair,
  craft,
  gas,
  iron,
  pipe,
  pool,
  stack,
  water,
  xiranite,
} from './modules.mjs'

// A makes waste liquid from copper wastewater. B starts on two deliveries from A,
// then reuses its own wastewater to make the second unit needed per cycle.
export function slag(minimal) {
  const ore = feed('copper_ore'),
    kiln = craft('copper_nugget', 'furnance_1_liquid'),
    metal = box()
  const coolant = water(),
    w1 = water(),
    w2 = water()
  const x1 = xiranite(),
    x2 = xiranite(),
    powder = stack(iron(), 'iron_powder')
  const a = craft('liquid_xiranite_poly', 'mix_pool_1'),
    b = craft('xiranite_poly', 'mix_pool_2')
  a.out[0].config.channelRecipes.ch2 = byOutput('liquid_xiranite', 'mix_pool_1').id
  const ca = cleaner('liquid_xiranite_lowpoly'),
    cb = cleaner('liquid_xiranite_lowpoly')
  b.out[0].config.channelRecipes.ch2 = byOutput('liquid_xiranite', 'mix_pool_2').id
  b.out[0].config.channelRecipes.ch3 = byOutput('liquid_xiranite_poly', 'mix_pool_2').id
  if (minimal) {
    return combine(
      [
        [coolant, 0, 1],
        [ore, 4, 0],
        [kiln, 4, 2],
        [metal, 4, 6],
        [w1, 4, 10],
        [x1, 7, 0],
        [powder, 10, 0],
        [b, 8, 10],
        [ca, 15, 9],
      ],
      [
        ...edges(ore, kiln),
        ...edges(kiln, metal),
        ...pipe(coolant, kiln, 'liquid_water'),
        ...pipe(kiln, b, 'liquid_sewage'),
        ...pipe(w1, b, 'liquid_water'),
        ...edges(x1, b),
        ...edges(powder, b),
        ...pipe(b, ca, 'liquid_xiranite_lowpoly'),
      ],
      b.out,
    )
  }
  return combine(
    [
      [coolant, 0, 2],
      [ore, 4, 0],
      [kiln, 4, 2],
      [metal, 4, 6],
      [w1, 0, 7],
      [x1, 9, 0],
      [a, 8, 4],
      [ca, 14, 4],
      [w2, 14, 9],
      [x2, 19, 0],
      [powder, 22, 0],
      [b, 20, 10],
      [cb, 27, 10],
    ],
    [
      ...edges(ore, kiln),
      ...edges(kiln, metal),
      ...pipe(coolant, kiln, 'liquid_water'),
      ...pipe(kiln, a, 'liquid_sewage'),
      ...pipe(w1, a, 'liquid_water'),
      ...edges(x1, a),
      ...pipe(a, ca, 'liquid_xiranite_lowpoly'),
      ...pipe(a, b, 'liquid_xiranite_poly'),
      ...pipe(w2, b, 'liquid_water'),
      ...edges(x2, b),
      ...edges(powder, b),
      ...pipe(b, cb, 'liquid_xiranite_lowpoly'),
    ],
    b.out,
  )
}

function jar(minimal) {
  const pair = minimal ? copper() : copperPair()
  const pump = gas('gas_inert'),
    shaper = craft('copper_jar')
  const x = Math.max(4, Math.floor((pair.w - shaper.w) / 2))
  return combine(
    [
      [pair, 0, 0],
      [pump, x - 4, pair.h + 1],
      [shaper, x, pair.h + 1],
    ],
    [...edges(pair, shaper), ...pipe(pump, shaper, 'gas_inert')],
    shaper.out,
  )
}

export const filterCore = (minimal) => stack(row(jar(minimal), xiranite()), 'filter_core')

export function heavy(minimal) {
  const core = filterCore(minimal),
    source = gas('gas_xiranite', 60),
    fuel = gas('gas_xiranite')
  const purifier = craft('gas_xiranite_enr', 'liquid_purifier_1_gas')
  const trans = craft('xiranite_enr_powder', 'transmuter_2_solidtrans')
  const y = core.h + 1
  return combine(
    [
      [core, 0, 0],
      [source, 1, y + 1],
      [purifier, 5, y],
      [fuel, 15, y - 4],
      [trans, 14, y],
    ],
    [
      ...edges(core, purifier),
      ...edges(core, purifier),
      ...pipe(source, purifier, 'gas_xiranite'),
      ...pipe(purifier, trans, 'gas_xiranite_enr'),
      ...pipe(fuel, trans, 'gas_xiranite', true),
    ],
    trans.out,
  )
}

function copperGas(minimal) {
  const source = minimal ? copper() : copperPair(),
    fuel = gas('gas_xiranite')
  const convert = craft('gas_copper', 'transmuter_2_gastrans')
  return combine(
    [
      [source, 0, 0],
      [fuel, 0, source.h + 1],
      [convert, 5, source.h + 1],
    ],
    [...edges(source, convert), ...pipe(fuel, convert, 'gas_xiranite', true)],
    convert.out,
  )
}

// Each purification line delivers 60 gas/min. Two copper gasifiers feed the same pipe.
function purified(minimal) {
  const core = filterCore(minimal),
    a = copperGas(minimal)
  const purifier = craft('gas_copper_enr', 'liquid_purifier_1_gas')
  const y = core.h + 1
  const left = a.w * (minimal ? 1 : 2)
  const entries = [
    [a, 0, 0],
    [core, left, 0],
    [purifier, left + 3, y],
  ]
  const links = [...edges(core, purifier), ...edges(core, purifier)]
  if (minimal) links.push(...pipe(a, purifier, 'gas_copper'))
  else {
    const b = copperGas(false),
      join = machine('pipe_converger', {}, 270)
    entries.push([b, a.w, 0], [join, a.w + 11, y + 2])
    links.push(
      ...pipe(a, join, 'gas_copper'),
      ...pipe(b, join, 'gas_copper'),
      ...pipe(join, purifier, 'gas_copper'),
    )
  }
  return combine(entries, links, purifier.out)
}

function alloy(minimal, hot, folded) {
  const input = purified(minimal),
    fuel = gas('gas_xiranite')
  const trans = craft(hot ? 'copper_enr2' : 'copper_enr', 'transmuter_2_solidtrans')
  const y = input.h - 5,
    x = input.out[0].position.x + 6
  fuel.out[0].rotation = 180
  if (!hot)
    return combine(
      [
        [input, 0, 0],
        [fuel, x + 6, y - 4],
        [trans, x, y],
      ],
      [...pipe(input, trans, 'gas_copper_enr'), ...pipe(fuel, trans, 'gas_xiranite', true)],
      trans.out,
    )
  const liquid = pool('liquid_xiranite', xiranite()),
    acid = craft('liquid_acid', 'water_pump_1')
  const acidGas = craft('gas_acid', 'transmuter_1_gastrans'),
    vapor = machine('vaporizer_1')
  const reactor = craft('gas_copper_enr2', 'gas_reactor_1'),
    source = gas('gas_xiranite')
  const plant = combine(
    [
      [liquid, 0, 0],
      [acid, 0, 10],
      [acidGas, 4, 9],
      [vapor, 10, 11],
      [reactor, 9, 14],
      [source, 4, 15],
      [trans, 15, 14],
      [fuel, 18, 10],
    ],
    [
      ...pipe(acid, acidGas, 'liquid_acid'),
      ...pipe(liquid, acidGas, 'liquid_xiranite', true),
      ...pipe(acidGas, vapor, 'gas_acid'),
      ...pipe(input, reactor, 'gas_copper_enr'),
      ...pipe(source, reactor, 'gas_xiranite'),
      ...pipe(reactor, trans, 'gas_copper_enr2'),
      ...pipe(fuel, trans, 'gas_xiranite', true),
    ],
    trans.out,
  )
  if (folded) {
    const part = rotate(stack(plant, 'copper_enr2_cmpt', 1, 8), 3)
    return combine(
      [
        [input, 0, 0],
        [part, 0, 16],
      ],
      [],
      part.out,
    )
  }
  return combine(
    [
      [input, 0, 0],
      [plant, input.w, 0],
    ],
    [],
    trans.out,
  )
}
export function alloyPart(minimal, hot, folded = false) {
  const ingot = alloy(minimal, hot, folded)
  if (folded) return ingot
  const shift = ingot.out[0].position.x + 1 - Math.floor((ingot.w - 3) / 2)
  return stack(ingot, hot ? 'copper_enr2_cmpt' : 'copper_enr_cmpt', 1, shift)
}
