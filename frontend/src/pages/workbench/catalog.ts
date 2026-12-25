import type { Catalog } from '../../api/model'
const aliases: Record<string, string> = {
  cmpt_mc_1: 'component_mc_1',
  water_pump_1: 'pump_1',
  seedcol_1: 'seedcollector_1',
  tools_asm_mc_1: 'tools_assebling_mc_1',
  power_sta_1: 'power_station_1',
  log_admission: 'log_conditioner',
  pipe_admission: 'log_pipe_conditioner',
  pipe_splitter: 'log_pipe_splitter',
  pipe_converger: 'log_pipe_converger',
  pipe_connector: 'log_pipe_connector',
  filling_pd_mc_1: 'filling_powder_mc_1',
  water_purifier_node_1: 'liquid_storager_nop_1',
}
const extra: Record<string, string> = {
  aic_gas_vent: '气矿',
  cheat_infinite_solid: '固体供货源',
  cheat_infinite_liquid: '液体供货源',
  cheat_infinite_gas: '气体供货源',
  cheat_belt_admission: '带速调试器',
  cheat_pipe_admission: '管速调试器',
  int_system_farm_terminal: '农业终端',
  water_purifier_node_1: '净水节点',
  magic_spawner_range_ming: '明域',
  magic_spawner_range_hui: '辉域',
  magic_spawner_range_heng: '恒域',
  wuling_fence_rail_5: '长围栏',
  wuling_fence_rail_3: '中围栏',
  wuling_fence_rail_2: '短围栏',
  wuling_fence_post: '围栏立柱',
  regional_test_building: '地区测试设备',
}
export const groups: Record<string, string> = {
  production: '生产与农业',
  logistics: '物流与仓储',
  resourcePower: '资源与电力',
  cheat: '调试工具',
}
export function category(group: string) {
  if (['basicProduction', 'advancedManufacturing', 'agriculture'].includes(group)) return 'production'
  if (['beltLogistics', 'pipeLogistics', 'warehouse', 'hidden'].includes(group)) return 'logistics'
  return group
}
const modes: Record<string, string> = {
  liquid: '液体',
  gas: '气体',
  gastrans: '气转',
  liquidtrans: '液转',
  solidtrans: '固转',
}
export function baseId(id: string) {
  return id.replace(/_(liquid|gas|gastrans|liquidtrans|solidtrans)$/, '')
}
export function label(c: Catalog, id?: string | null) {
  if (!id) return '空槽'
  if (id.endsWith('_1x1'))
    return (id.startsWith('belt') ? '传送带' : '管道') + (id.includes('turn') ? '弯道' : '直段')
  const base = baseId(id)
  return (
    extra[id] ??
    c.names[id] ??
    (c.names[aliases[base] ?? base] ?? id) + (base === id ? '' : ' · ' + modes[id.slice(base.length + 1)])
  )
}
export function icon(c: Catalog, id: string, mode = 'device-icons') {
  if (id === 'aic_gas_vent') return icon(c, 'item_gas_xiranite', 'item-icons')
  const key = id.endsWith('_1x1') ? (id.startsWith('belt') ? 'belt' : 'log_pipe_01') : baseId(id)
  const a = c.art[id] ?? c.art[aliases[key] ?? key]
  return a?.[mode] ?? a?.['device-icons'] ?? a?.['item-icons'] ?? a?.sprites
}
export const isWire = (id: string) => id.endsWith('_1x1')
export const humanBase = (id: string) =>
  (
    ({
      wuling_protocol_core: '武陵核心',
      valley4_protocol_core: '四号谷地核心',
      wuling_tianwangping_aid: '天王坪',
      wuling_heart_repair_station: '维修站',
      stm_hongs_3: '首墩',
      wuling_old_dam_construction_site: '旧水坝',
      wuling_agricultural_land: '武陵农田',
      valley4_refugee_shelter: '难民收容所',
      valley4_infra_outpost: '基建前哨',
      valley4_rebuilt_command: '重建指挥部',
      draft_box: '武陵草稿',
      valley4_draft_box: '谷地草稿',
      regional_main: '白垩洲',
      regional_draft_box: '白垩洲草稿',
    }) as Record<string, string>
  )[id] ?? id
