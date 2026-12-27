import { worldRange } from './special'
import { vent, pump, gases, covered, snapResource, allowed, spacing } from './resources'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Application, Assets, Container, Graphics, Sprite, Texture, Rectangle, Text } from 'pixi.js'
import { Compass, Crosshair, Minus, Plus } from 'lucide-react'
import type { Blueprint, Catalog, Entity, Frame, Point } from '../../api/model'
import {
  allowsOverlap,
  add,
  bounds,
  diff,
  key,
  occupancy,
  ports,
  rect,
  route,
  steps,
  create,
  snap,
} from './geometry.ts'
import { label, icon, isWire } from './catalog'
import { capabilities } from './capabilities.ts'
import { classifyDeviceTick } from '../../apis/simulation/deviceState'
import type { EntityDiff } from './experiment'

export type HighlightChain = { rootId: string; nodeIds: string[]; tick: number }
export type HighlightSegment = { cells: string[]; bottleneckCellId?: string }

type Props = {
  c: Catalog
  es: Entity[]
  links: Blueprint['slotLinks']
  selected: string[]
  tool: string
  turn: number
  frame?: Frame
  setSelection: (ids: string[]) => void
  place: (es: Entity[], moving: boolean, keepTool?: boolean) => void
  cancel: () => void
  notice: (s: string) => void
  inspect: (id: string) => void
  eyedrop: (id: string) => void
  resetYaw: () => void
  onHoverChange?: (id: string | undefined) => void
  focus: { id?: string }
  layer: number
  yaw: number
  stamp?: Entity[]
  power: boolean
  overlayIcons: boolean
  region?: Catalog['baseDefinitions'][number]
  warnings: { id?: string; message: string }[]
  playing: boolean
  speed: number
  heat?: ReadonlyMap<string, number>
  highlightChain?: HighlightChain | null
  highlightSegment?: HighlightSegment | null
  ghostDiff?: EntityDiff | null
}
type Camera = { x: number; y: number; z: number }
type Gesture = {
  start: Point
  screen: Point
  cam: Camera
  kind: 'pan' | 'rightPan' | 'midPan' | 'box' | 'drag' | 'wire'
  ids: string[]
  hit?: string
  moved?: boolean
  extend: boolean
}
type GhostTip = { text: string; x: number; y: number; error: boolean }

const accent = 0xffe13b,
  aqua = 0x51dcf1,
  gold = 0xffc467,
  danger = 0xff5e52,
  blockedTint = 0xff823a,
  addedTint = 0x22c55e,
  chainTint = 0xffa847

const turnPoint = (p: Point, angle: number) =>
  [p, { x: -p.y, y: p.x }, { x: -p.x, y: -p.y }, { x: p.y, y: -p.x }][(angle + 4) % 4]
const cell = (p: Point) => ({ x: Math.floor(p.x), y: Math.floor(p.y) })
const arrow = (g: Graphics, x: number, y: number, dir: number, size: number, color: number) => {
  const s = steps[dir],
    t = steps[(dir + 1) % 4]
  g.poly([
    x + s.x * size,
    y + s.y * size,
    x - s.x * size * 0.8 + t.x * size,
    y - s.y * size * 0.8 + t.y * size,
    x - s.x * size * 0.8 - t.x * size,
    y - s.y * size * 0.8 - t.y * size,
  ]).fill(color)
}
const center = (p: Point) => ({ x: p.x + 0.5, y: p.y + 0.5 })
const clear = (layer: Container) =>
  layer.removeChildren().forEach((child) => child.destroy({ children: true }))
const textures = new Map<string, Texture>()

function itemIconUrl(c: Catalog, itemId?: string | null): string | undefined {
  if (!itemId) return undefined
  const direct = icon(c, itemId, 'item-icons')
  if (direct) return direct
  const [vessel, fill] = itemId.split('_filled_')
  const base = fill ? vessel : itemId.replace(/^(item_corp_.+)_2$/, '$1_1')
  return icon(c, base, 'item-icons') ?? icon(c, itemId)
}

function deviceBadgeItem(
  c: Catalog,
  e: Entity,
  es: Entity[],
  links: Blueprint['slotLinks'],
  frame?: Frame,
): { itemId?: string; count?: number } {
  const def = c.defs[e.definitionId]
  if (!def || isWire(e.definitionId)) return {}
  if (e.definitionId === vent) return { itemId: String(e.config.itemId ?? 'item_gas_xiranite') }
  if (e.definitionId === pump) {
    const nodes = covered(c, e, es)
    if (nodes.length === 1) return { itemId: String(nodes[0].config.itemId ?? 'item_gas_xiranite') }
    return {}
  }
  const snap = frame?.devices[e.id]
  const profile = capabilities(def)
  if (profile.producer) {
    const activeRecipeId =
      (snap && Object.values(snap.channelRecipes).find((ch) => ch?.recipeId)?.recipeId) ||
      Object.values((e.config.channelRecipes ?? {}) as Record<string, string>).find(Boolean)
    if (activeRecipeId) {
      const recipe = c.recipeDefinitions.find((r) => r.id === activeRecipeId)
      const out = recipe?.outputs[0]?.itemId ?? recipe?.inputs[0]?.itemId
      if (out) return { itemId: out }
    }
    const liveItem = snap?.slotItems.find((s) => s.count > 0 && s.itemType)?.itemType
    if (liveItem) return { itemId: liveItem }
  }
  if (profile.warehouse.length > 0 || profile.source.length > 0) {
    const slot = profile.slots.find((s) => s.warehouse || s.infinite)
    if (slot) {
      const binding = links.find(
        (l) =>
          l.source.entityId === e.id &&
          l.source.storageSlotGroupId === slot.group &&
          l.source.slotId === slot.id &&
          l.target.entityId === 'warehouse',
      )
      const id = String(e.config[slot.prefix + 'initialItemType'] ?? binding?.target.slotId ?? slot.initialItemType ?? '')
      if (id) return { itemId: id }
    }
  }
  if (profile.box || profile.tank) {
    if (snap) {
      const counts = new Map<string, number>()
      for (const s of snap.slotItems) {
        if (s.itemType && s.count > 0) counts.set(s.itemType, (counts.get(s.itemType) ?? 0) + s.count)
      }
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
      if (top) return { itemId: top[0], count: top[1] }
    }
    for (const s of profile.slots) {
      const id = String(e.config[s.prefix + 'initialItemType'] ?? '')
      const count = Number(e.config[s.prefix + 'initialCount'] ?? 0)
      if (id && count > 0) return { itemId: id, count }
    }
  }
  return {}
}

function drawBoltGlyph(g: Graphics, cx: number, cy: number, r: number) {
  g.poly([
    cx + r * 0.12,
    cy - r * 0.62,
    cx - r * 0.44,
    cy + r * 0.08,
    cx - r * 0.02,
    cy + r * 0.08,
    cx - r * 0.18,
    cy + r * 0.64,
    cx + r * 0.44,
    cy - r * 0.08,
    cx + r * 0.04,
    cy - r * 0.08,
  ]).fill(0xffffff)
}

function drawExclamationGlyph(g: Graphics, cx: number, cy: number, r: number) {
  g.rect(cx - r * 0.15, cy - r * 0.56, r * 0.3, r * 0.66).fill(0xffffff)
  g.circle(cx, cy + r * 0.38, r * 0.17).fill(0xffffff)
}

function drawDashedArc(g: Graphics, from: Point, to: Point, color: number, alpha = 0.88, width = 0.085) {
  const dx = to.x - from.x,
    dy = to.y - from.y
  const dist = Math.hypot(dx, dy)
  if (dist < 0.01) return
  const bend = Math.min(3.5, dist * 0.18)
  const mx = (from.x + to.x) / 2 - (dy / dist) * bend
  const my = (from.y + to.y) / 2 + (dx / dist) * bend
  const stepsCount = Math.max(10, Math.min(80, Math.round(dist * 3.5)))
  const pt = (t: number) => ({
    x: (1 - t) * (1 - t) * from.x + 2 * (1 - t) * t * mx + t * t * to.x,
    y: (1 - t) * (1 - t) * from.y + 2 * (1 - t) * t * my + t * t * to.y,
  })
  for (let i = 0; i < stepsCount; i += 2) {
    const a = pt(i / stepsCount)
    const b = pt(Math.min(1, (i + 1.15) / stepsCount))
    g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ width, color, alpha })
  }
  const mid = pt(0.5)
  const ahead = pt(0.54)
  const angle = Math.atan2(ahead.y - mid.y, ahead.x - mid.x)
  const sz = Math.max(0.28, width * 3.1)
  g.poly([
    mid.x + Math.cos(angle) * sz,
    mid.y + Math.sin(angle) * sz,
    mid.x + Math.cos(angle + 2.4) * sz * 0.85,
    mid.y + Math.sin(angle + 2.4) * sz * 0.85,
    mid.x + Math.cos(angle - 2.4) * sz * 0.85,
    mid.y + Math.sin(angle - 2.4) * sz * 0.85,
  ]).fill({ color, alpha })
  g.circle(from.x, from.y, 0.2).fill({ color, alpha })
  g.circle(to.x, to.y, 0.2).fill({ color, alpha })
}

function parseCellCoord(raw: string): Point | undefined {
  const m = /^(-?\d+)[,:](-?\d+)$/.exec(raw.trim())
  if (!m) return undefined
  return { x: Number(m[1]), y: Number(m[2]) }
}

function spriteFlip(url: string | undefined, definitionId: string) {
  return url?.startsWith('sprites/') &&
    !/^(pump_|water_pump|gas_pump|liquid_storager|gas_storager|log_|pipe_|power_|sp_)/.test(definitionId)
    ? 180
    : 0
}

// Footprint sprites may have asymmetrical transparent padding (especially warehouse ports).
// Only trim transparent pixels, then apply a uniform scale to the rotated footprint.
async function loadTexture(url: string) {
  const t = await Assets.load<Texture>(url)
  if (!url.startsWith('sprites/')) return t
  const canvas = document.createElement('canvas')
  const w = (canvas.width = t.width),
    h = (canvas.height = t.height)
  const ctx = canvas.getContext('2d')
  if (!ctx || !t.source.resource) return t
  ctx.drawImage(t.source.resource as CanvasImageSource, 0, 0)
  const pixels = ctx.getImageData(0, 0, w, h).data
  let x = w,
    y = h,
    right = 0,
    bottom = 0
  for (let i = 3; i < pixels.length; i += 4) {
    if (!pixels[i]) continue
    const index = i >> 2,
      col = index % w,
      row = Math.floor(index / w)
    x = Math.min(col, x)
    right = Math.max(col, right)
    y = Math.min(row, y)
    bottom = Math.max(row, bottom)
  }
  return right > x && bottom > y
    ? new Texture({ source: t.source, frame: new Rectangle(x, y, right - x + 1, bottom - y + 1) })
    : t
}

function mount(
  app: Application,
  node: HTMLElement,
  props: () => Props,
  onZoom: (n: number) => void,
  onHoverEntity: (id: string | undefined) => void,
  onGhostTip: (tip: GhostTip | undefined) => void,
) {
  const grid = new Graphics(),
    world = new Container(),
    regionLayer = new Graphics(),
    rangeLayer = new Graphics(),
    devices = new Container(),
    badgeLayer = new Container(),
    linkLayer = new Graphics(),
    diffLayer = new Graphics(),
    diffSprites = new Container(),
    heatLayer = new Graphics(),
    segmentLayer = new Graphics(),
    chainLayer = new Graphics(),
    overlay = new Container(),
    cargoLayer = new Container(),
    hoverSprites = new Container(),
    hover = new Graphics()

  world.addChild(
    regionLayer,
    rangeLayer,
    devices,
    badgeLayer,
    linkLayer,
    diffSprites,
    diffLayer,
    heatLayer,
    segmentLayer,
    chainLayer,
    overlay,
    cargoLayer,
    hoverSprites,
    hover,
  )
  app.stage.addChild(grid, world)

  let cam = { x: 0, y: 0, z: 1 },
    drag: Gesture | undefined,
    pointer: Point | undefined,
    ghost: Entity[] = [],
    issue = '',
    hoveredId: string | undefined,
    lastClick: { id: string; at: number } | undefined,
    lastTipKey = ''

  let last: Props | undefined,
    occupied = occupancy(props().c, props().es)
  const pick = (p: Point) => occupied.get(key(p)) ?? []
  let pendingDraw = 0

  function draw() {
    if (!pendingDraw)
      pendingDraw = requestAnimationFrame(() => {
        pendingDraw = 0
        app.render()
      })
  }

  const project = (p: Point, c0: Camera) =>
    turnPoint({ x: (p.x - c0.x) / c0.z, y: (p.y - c0.y) / c0.z }, -props().yaw)

  const tracks = new Map<string, Texture>()
  function track(name: string) {
    const atlas = textures.get('logistics.webp')
    const r = props().c.tracks[name]
    if (!atlas || !r) return
    if (!tracks.has(name)) tracks.set(name, new Texture({ source: atlas.source, frame: new Rectangle(...r) }))
    return tracks.get(name)
  }

  function sprite(
    layer: Container,
    url: string | undefined,
    x: number,
    y: number,
    w: number,
    h: number,
    rotation = 0,
    alpha = 1,
    tint?: number,
  ) {
    if (!url) return
    const texture = url.startsWith('track:') ? track(url.slice(6)) : textures.get(url)
    if (!texture) return
    const img = new Sprite(texture)
    img.anchor.set(0.5)
    img.position.set(x + w / 2, y + h / 2)
    img.angle = rotation
    img.alpha = alpha
    if (tint !== undefined) img.tint = tint
    img.scale.set(
      Math.min((rotation % 180 ? h : w) / texture.width, (rotation % 180 ? w : h) / texture.height),
    )
    layer.addChild(img)
  }

  const captions: { text: Text; width: number; landmark: boolean }[] = []
  const badges: { node: Container; minSide: number }[] = []

  function align() {
    const yawDeg = -props().yaw * 90
    const showBadges = props().overlayIcons
    for (const { text, width, landmark } of captions) {
      text.angle = yawDeg
      text.scale.set(Math.min((width / text.width) * text.scale.x, 0.72 / cam.z))
      text.visible = (landmark || !showBadges) && cam.z * width >= 62
    }
    for (const { node: b, minSide } of badges) {
      b.angle = yawDeg
      b.visible = showBadges && cam.z * minSide >= 38
    }
  }

  function camera() {
    align()
    world.position.set(cam.x, cam.y)
    world.scale.set(cam.z)
    world.angle = props().yaw * 90
    grid.clear()
    const { width, height } = app.screen
    const step = cam.z * (cam.z < 9 ? 5 : 1)
    for (let a = 0; a < 2; a++) {
      const off = a ? cam.y : cam.x
      for (let i = Math.floor(-off / step); i <= ((a ? height : width) - off) / step; i++) {
        const v = Math.round(off + step * i) + 0.5
        grid
          .moveTo(a ? 0 : v, a ? v : 0)
          .lineTo(a ? width : v, a ? v : height)
          .stroke({ width: 1, color: 0x85979e, alpha: i % 5 === 0 ? 0.22 : 0.085 })
      }
    }
    onZoom(Math.round((cam.z * 100) / 44))
    draw()
  }

  function fit(id?: string) {
    const { c, es } = props()
    const target = id ? es.filter((e) => e.id === id) : es
    const chosen = props().region?.areas[0]
    const ring = chosen?.outerRing
    const b =
      id === '@ring' && chosen && ring
        ? {
            x: chosen.bounds.minX - ring.left,
            y: chosen.bounds.minY - ring.top,
            w: chosen.bounds.maxX - chosen.bounds.minX + ring.left + ring.right,
            h: chosen.bounds.maxY - chosen.bounds.minY + ring.top + ring.bottom,
          }
        : bounds(c, target.length ? target : es)
    const { width, height } = app.screen
    const yaw = props().yaw
    const mid = turnPoint({ x: b.x + b.w / 2, y: b.y + b.h / 2 }, yaw)
    const room = height - (id || target.length === 1 ? 0 : 60)
    const z = Math.max(
      0.05,
      Math.min(
        (width - 110) / ((yaw % 2 ? b.h : b.w) + 1),
        (room - 68) / ((yaw % 2 ? b.w : b.h) + 1),
        id ? 86 : 74,
      ),
    )
    cam = { x: width / 2 - mid.x * z, y: room / 2 - mid.y * z, z }
    camera()
  }

  function zoom(factor: number, pos = { x: app.screen.width / 2, y: app.screen.height / 2 }) {
    const anchor = turnPoint(project(pos, cam), props().yaw),
      z = Math.max(0.05, Math.min(140, cam.z * factor))
    cam = { x: pos.x - anchor.x * z, y: pos.y - anchor.y * z, z }
    camera()
  }

  function paintRegions() {
    regionLayer.clear()
    for (const { bounds: b, outerRing: r } of props().region?.areas ?? []) {
      if (r) {
        const x = b.minX - r.left,
          y = b.minY - r.top,
          w = b.maxX - b.minX + r.left + r.right,
          h = b.maxY - b.minY + r.top + r.bottom
        regionLayer.rect(x, y, w, h).stroke({ width: 0.1, color: 0xbda2fd, alpha: 0.8 })
        regionLayer
          .rect(x, y, w, r.top)
          .rect(x, b.maxY, w, r.bottom)
          .rect(x, b.minY, r.left, b.maxY - b.minY)
          .rect(b.maxX, b.minY, r.right, b.maxY - b.minY)
          .fill({ color: 0x9a74fa, alpha: 0.12 })
      }
      regionLayer
        .rect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY)
        .stroke({ width: 0.12, color: aqua, alpha: 0.72 })
    }
  }

  function paintRanges() {
    rangeLayer.clear()
    const { c, es, power, selected, tool } = props()
    const placingDef = c.defs[tool]
    const placingNeedsPower = Boolean(placingDef && placingDef.powerDemand > 0)
    const placingHasRange = Boolean(placingDef && placingDef.ranges.length > 0)
    const showPower = power || placingNeedsPower || placingHasRange
    const focusIds = new Set([...selected, ...(hoveredId ? [hoveredId] : [])])

    for (const e of es) {
      const def = c.defs[e.definitionId]
      if (!def?.ranges.length) continue
      const isFocused = focusIds.has(e.id)
      for (const range of def.ranges) {
        const isPower = range.interactionKind === 'power'
        if ((isPower && showPower) || isFocused) {
          const r = worldRange(def, e, range)
          const tint = isPower ? accent : aqua
          const strong = isFocused || power
          rangeLayer
            .rect(r.x, r.y, r.width, r.height)
            .fill({ color: tint, alpha: strong ? 0.08 : 0.045 })
            .stroke({ width: strong ? 0.045 : 0.03, color: tint, alpha: strong ? 0.55 : 0.3 })
        }
      }
    }

    // Preview ranges of ghost buildings being placed / moved
    for (const e of ghost) {
      const def = c.defs[e.definitionId]
      if (!def?.ranges.length) continue
      for (const range of def.ranges) {
        const r = worldRange(def, e, range)
        const tint = range.interactionKind === 'power' ? accent : aqua
        rangeLayer
          .rect(r.x, r.y, r.width, r.height)
          .fill({ color: tint, alpha: 0.11 })
          .stroke({ width: 0.055, color: tint, alpha: 0.8 })
      }
    }
  }

  function paintLinks() {
    linkLayer.clear()
    const { c, es, links, selected } = props()
    if (!links.length) return
    const focusIds = new Set([...selected, ...(hoveredId ? [hoveredId] : [])])
    if (!focusIds.size) return
    const byId = new Map(es.map((e) => [e.id, e]))
    for (const l of links) {
      if (l.target.entityId === 'warehouse') continue
      if (!focusIds.has(l.source.entityId) && !focusIds.has(l.target.entityId)) continue
      const src = byId.get(l.source.entityId)
      const dst = byId.get(l.target.entityId)
      if (!src || !dst) continue
      const sr = rect(c, src),
        dr = rect(c, dst)
      drawDashedArc(
        linkLayer,
        { x: dr.x + dr.w / 2, y: dr.y + dr.h / 2 },
        { x: sr.x + sr.w / 2, y: sr.y + sr.h / 2 },
        aqua,
      )
    }
  }

  function paint() {
    clear(devices)
    captions.length = 0
    const { c, es, layer } = props()
    const ink = devices.addChild(new Graphics())
    const marks = new Graphics()

    for (const e of [...es, ...(props().region?.builtinEntities ?? [])]) {
      if (!c.defs[e.definitionId]) continue
      const r = rect(c, e),
        p = center(r),
        ps = ports(c, e),
        wire = isWire(e.definitionId)
      if (e.definitionId === vent) {
        const tint = e.config.itemId === 'item_gas_inert' ? 0x72dafb : 0xc895ff
        marks.circle(p.x, p.y, 0.47).fill(0x131929).stroke({ color: tint, width: 0.08 })
        marks.circle(p.x, p.y, 0.26).fill(tint)
        continue
      }
      if (wire) {
        const pipe = e.definitionId.startsWith('pipe'),
          color = pipe ? aqua : gold
        if ((layer === 1 && pipe) || (layer === 2 && !pipe)) continue
        const from = ps.find((t) => t.input)!.dir
        const to = ps.find((t) => !t.input)!.dir
        const shape = (to - from + 4) % 4 === 2 ? 'straight' : (to - from + 4) % 4 === 3 ? 'left' : 'right'
        const name = pipe ? 'pipe/empty/' + shape + '/01' : 'belt/' + shape
        const [u, v] = [ps.find((t) => t.input)!, ps.find((t) => !t.input)!].map((t) => steps[t.dir])
        for (const [width, tint] of [
          [0.66, 0x0d1318],
          [0.51, pipe ? 0x297189 : 0x615547],
          [0.34, pipe ? 0x174857 : 0x353533],
        ]) {
          ink
            .moveTo(p.x + u.x * 0.53, p.y + u.y * 0.53)
            .lineTo(p.x, p.y)
            .lineTo(p.x + v.x * 0.53, p.y + v.y * 0.53)
            .stroke({ width, color: tint, join: 'round' })
        }
        sprite(devices, 'track:' + name, p.x - 0.501, p.y - 0.501, 1.002, 1.002, from * 90)
        arrow(marks, p.x, p.y, ps.find((t) => !t.input)!.dir, 0.118, color)
        continue
      }
      ink.roundRect(r.x + 0.04, r.y + 0.1, r.w - 0.08, r.h - 0.05, 0.14).fill(0x0c1216)
      ink
        .roundRect(r.x + 0.04, r.y + 0.04, r.w - 0.08, r.h - 0.08, 0.14)
        .fill(0x2b353e)
        .stroke({ color: 0x738189, width: 0.032 })
      const url = icon(c, e.definitionId, 'sprites')
      sprite(
        devices,
        url,
        r.x + 0.06,
        r.y + 0.06,
        r.w - 0.12,
        r.h - 0.12,
        e.rotation + spriteFlip(url, e.definitionId),
      )
      if (Math.min(r.w, r.h) >= 2 && !e.definitionId.startsWith('log_hongs_bus')) {
        const landmark = e.definitionId.startsWith('sp_hub') || e.definitionId.startsWith('sp_sub_hub')
        const text = new Text({
          text: label(c, e.definitionId),
          style: {
            fontFamily: 'Microsoft YaHei UI',
            fontWeight: 'bold',
            fontSize: 26,
            fill: 0xf0f6fa,
            stroke: { width: 5, color: 0x091016 },
          },
        })
        text.anchor.set(0.5)
        text.position.set(r.x + r.w / 2, r.y + r.h - 0.5)
        devices.addChild(text)
        captions.push({ text, width: Math.min(r.w, r.h) - 0.28, landmark })
      }
      if (!url) ink.circle(p.x, p.y, 0.19).fill(0x92a9aa)
      for (const t of ps) {
        if ((layer === 1 && t.pipe) || (layer === 2 && !t.pipe)) continue
        const s = steps[t.dir],
          x = t.cell.x + 0.5 + s.x * 0.46,
          y = t.cell.y + 0.5 + s.y * 0.46
        marks.circle(x, y, 0.177).fill(0x10171c)
        arrow(marks, x, y, t.input ? (t.dir + 2) % 4 : t.dir, 0.104, t.pipe ? aqua : gold)
      }
    }
    devices.addChild(marks)
    align()
  }

  function paintBadges() {
    clear(badgeLayer)
    badges.length = 0
    const { c, es, links, frame, overlayIcons } = props()
    if (!overlayIcons) return
    const urlsToPreload: (string | undefined)[] = []

    for (const e of es) {
      if (isWire(e.definitionId) || e.definitionId === vent || e.definitionId.startsWith('log_hongs_bus')) continue
      const { itemId } = deviceBadgeItem(c, e, es, links, frame)
      if (!itemId) continue
      const url = itemIconUrl(c, itemId)
      if (!url) continue
      if (!textures.has(url)) {
        urlsToPreload.push(url)
        continue
      }
      const r = rect(c, e)
      const minSide = Math.min(r.w, r.h)
      const size = Math.min(1.24, Math.max(0.64, minSide * 0.44))
      const node = new Container()
      node.position.set(r.x + r.w / 2, r.y + r.h * 0.47)
      const plate = new Graphics()
      plate
        .roundRect(-size / 2, -size / 2, size, size, size * 0.22)
        .fill({ color: 0x0d151d, alpha: 0.86 })
        .stroke({ color: 0x627788, width: 0.045, alpha: 0.9 })
      node.addChild(plate)
      sprite(node, url, -size * 0.42, -size * 0.42, size * 0.84, size * 0.84)
      badgeLayer.addChild(node)
      badges.push({ node, minSide })
    }
    if (urlsToPreload.length) preload(urlsToPreload, false, true)
    align()
  }

  const cargoById = new Map<string, { node: Container; item: string; inlet: Point; loaded: boolean }>()
  const g = overlay.addChild(new Graphics())
  let animation = 0
  let pulseAnim = 0
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')

  function paintDiff() {
    diffLayer.clear()
    clear(diffSprites)
    const { c, ghostDiff } = props()
    if (!ghostDiff) return

    for (const e of ghostDiff.added) {
      if (!c.defs[e.definitionId]) continue
      const r = rect(c, e)
      diffLayer
        .roundRect(r.x - 0.04, r.y - 0.04, r.w + 0.08, r.h + 0.08, 0.14)
        .fill({ color: addedTint, alpha: 0.18 })
        .stroke({ color: addedTint, width: 0.09, alpha: 0.92 })
      for (const cx of [r.x, r.x + r.w]) {
        for (const cy of [r.y, r.y + r.h]) {
          diffLayer.rect(cx - 0.08, cy - 0.08, 0.16, 0.16).fill({ color: addedTint, alpha: 0.95 })
        }
      }
    }

    for (const e of ghostDiff.deleted) {
      if (!c.defs[e.definitionId]) continue
      const r = rect(c, e)
      if (!isWire(e.definitionId) && e.definitionId !== vent) {
        const url = icon(c, e.definitionId, 'sprites')
        sprite(
          diffSprites,
          url,
          r.x + 0.06,
          r.y + 0.06,
          r.w - 0.12,
          r.h - 0.12,
          e.rotation + spriteFlip(url, e.definitionId),
          0.32,
          0xff8a80,
        )
      }
      diffLayer
        .roundRect(r.x + 0.02, r.y + 0.02, r.w - 0.04, r.h - 0.04, 0.14)
        .fill({ color: danger, alpha: 0.2 })
        .stroke({ color: danger, width: 0.08, alpha: 0.88 })
      diffLayer
        .moveTo(r.x + 0.12, r.y + 0.12)
        .lineTo(r.x + r.w - 0.12, r.y + r.h - 0.12)
        .moveTo(r.x + r.w - 0.12, r.y + 0.12)
        .lineTo(r.x + 0.12, r.y + r.h - 0.12)
        .stroke({ color: danger, width: 0.06, alpha: 0.72 })
    }

    for (const m of ghostDiff.moved) {
      if (!c.defs[m.definitionId]) continue
      const ra = rect(c, m.entityA)
      const rb = rect(c, m.entityB)
      if (!isWire(m.entityA.definitionId) && m.entityA.definitionId !== vent) {
        const url = icon(c, m.entityA.definitionId, 'sprites')
        sprite(
          diffSprites,
          url,
          ra.x + 0.06,
          ra.y + 0.06,
          ra.w - 0.12,
          ra.h - 0.12,
          m.fromRotation + spriteFlip(url, m.entityA.definitionId),
          0.3,
          0xffd180,
        )
      }
      diffLayer
        .roundRect(ra.x + 0.02, ra.y + 0.02, ra.w - 0.04, ra.h - 0.04, 0.14)
        .fill({ color: gold, alpha: 0.1 })
        .stroke({ color: gold, width: 0.065, alpha: 0.72 })
      diffLayer
        .roundRect(rb.x - 0.03, rb.y - 0.03, rb.w + 0.06, rb.h + 0.06, 0.14)
        .stroke({ color: aqua, width: 0.08, alpha: 0.92 })
      const from = { x: ra.x + ra.w / 2, y: ra.y + ra.h / 2 }
      const to = { x: rb.x + rb.w / 2, y: rb.y + rb.h / 2 }
      if (Math.hypot(to.x - from.x, to.y - from.y) > 0.08) {
        drawDashedArc(diffLayer, from, to, gold, 0.92, 0.09)
      } else if (m.rotationChanged) {
        diffLayer.circle(to.x, to.y, Math.min(rb.w, rb.h) * 0.42).stroke({ color: gold, width: 0.07, alpha: 0.9 })
      }
    }

    for (const mod of ghostDiff.modified) {
      if (!c.defs[mod.definitionId]) continue
      const r = rect(c, mod.entityB)
      diffLayer
        .roundRect(r.x - 0.02, r.y - 0.02, r.w + 0.04, r.h + 0.04, 0.14)
        .fill({ color: gold, alpha: 0.09 })
        .stroke({ color: gold, width: 0.085, alpha: 0.9 })
    }
  }

  function paintSegment(pulse = 1) {
    segmentLayer.clear()
    const { c, es, highlightSegment } = props()
    if (!highlightSegment?.cells.length) return
    const byId = new Map(es.map((e) => [e.id, e]))
    const bottleneck = highlightSegment.bottleneckCellId
    for (const cellRef of highlightSegment.cells) {
      const entity = byId.get(cellRef)
      const r = entity
        ? rect(c, entity)
        : (() => {
            const pt = parseCellCoord(cellRef)
            return pt ? { x: pt.x, y: pt.y, w: 1, h: 1 } : undefined
          })()
      if (!r) continue
      const isBottleneck = cellRef === bottleneck
      if (isBottleneck) {
        segmentLayer
          .roundRect(r.x - 0.08, r.y - 0.08, r.w + 0.16, r.h + 0.16, 0.18)
          .fill({ color: danger, alpha: 0.22 * pulse })
          .stroke({ color: danger, width: 0.11, alpha: 0.95 })
        segmentLayer
          .circle(r.x + r.w / 2, r.y + r.h / 2, Math.max(r.w, r.h) * (0.62 + 0.14 * pulse))
          .stroke({ color: blockedTint, width: 0.06, alpha: 0.78 * pulse })
      } else {
        segmentLayer
          .roundRect(r.x + 0.03, r.y + 0.03, r.w - 0.06, r.h - 0.06, 0.12)
          .fill({ color: aqua, alpha: 0.18 + 0.08 * pulse })
          .stroke({ color: aqua, width: 0.075, alpha: 0.88 })
      }
    }
  }

  function paintChain(pulse = 1) {
    chainLayer.clear()
    const { c, es, highlightChain } = props()
    if (!highlightChain) return
    const byId = new Map(es.map((e) => [e.id, e]))
    const orderedIds = highlightChain.nodeIds.length ? highlightChain.nodeIds : [highlightChain.rootId]
    const nodes = orderedIds
      .map((id) => ({ id, entity: byId.get(id) }))
      .filter((x): x is { id: string; entity: Entity } => Boolean(x.entity && c.defs[x.entity.definitionId]))

    for (let i = 0; i < nodes.length - 1; i++) {
      const ra = rect(c, nodes[i].entity)
      const rb = rect(c, nodes[i + 1].entity)
      const from = { x: ra.x + ra.w / 2, y: ra.y + ra.h / 2 }
      const to = { x: rb.x + rb.w / 2, y: rb.y + rb.h / 2 }
      chainLayer
        .moveTo(from.x, from.y)
        .lineTo(to.x, to.y)
        .stroke({ color: danger, width: 0.22, alpha: 0.22 * pulse, cap: 'round' })
      drawDashedArc(chainLayer, from, to, danger, 0.65 + 0.35 * pulse, 0.095)
    }

    for (const { id, entity } of nodes) {
      const r = rect(c, entity)
      const isRoot = id === highlightChain.rootId
      const cx = r.x + r.w / 2
      const cy = r.y + r.h / 2
      if (isRoot) {
        const ringPad = 0.14 + 0.1 * pulse
        chainLayer
          .roundRect(r.x - ringPad, r.y - ringPad, r.w + ringPad * 2, r.h + ringPad * 2, 0.22)
          .fill({ color: danger, alpha: 0.16 * pulse })
          .stroke({ color: danger, width: 0.11, alpha: 0.96 })
        chainLayer
          .circle(cx, cy, Math.max(r.w, r.h) * 0.56 + 0.18 * pulse)
          .stroke({ color: danger, width: 0.06, alpha: 0.72 * pulse })
        chainLayer.circle(cx, r.y - 0.22, 0.18).fill(danger).stroke({ color: 0x0d151d, width: 0.045 })
      } else {
        chainLayer
          .roundRect(r.x - 0.06, r.y - 0.06, r.w + 0.12, r.h + 0.12, 0.16)
          .fill({ color: chainTint, alpha: 0.12 * pulse })
          .stroke({ color: chainTint, width: 0.085, alpha: 0.72 + 0.22 * pulse })
      }
    }
  }

  function syncPulseLoop() {
    cancelAnimationFrame(pulseAnim)
    pulseAnim = 0
    const p = props()
    const needsPulse = Boolean(
      p.highlightChain || (p.highlightSegment?.cells.length && p.highlightSegment.bottleneckCellId),
    )
    if (!needsPulse) return
    if (reduced.matches) {
      paintSegment(1)
      paintChain(1)
      draw()
      return
    }
    const start = performance.now()
    const tickPulse = (now: number) => {
      if (destroyed) return
      const pulse = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(((now - start) / 650) * Math.PI))
      paintSegment(pulse)
      paintChain(pulse)
      draw()
      pulseAnim = requestAnimationFrame(tickPulse)
    }
    pulseAnim = requestAnimationFrame(tickPulse)
  }

  function highlight() {
    cancelAnimationFrame(animation)
    const motion: { node: Container; s: Point }[] = []
    const incoming = new Set(props().frame?.transfers.map((t) => t.targetSlotId.split('/node:')[0]) ?? [])
    const errors = new Set(props().warnings.map((w) => w.id))
    const visible = new Set<string>()
    g.clear()
    const { es, selected, c, frame } = props()
    const ids = new Set(selected)

    for (const e of es) {
      const def = c.defs[e.definitionId]
      if (!def) continue
      const r = rect(c, e),
        d = frame?.devices[e.id]
      if (ids.has(e.id)) {
        g.roundRect(r.x - 0.04, r.y - 0.04, r.w + 0.08, r.h + 0.08, 0.14)
          .fill({ color: accent, alpha: 0.1 })
          .stroke({ color: accent, width: 0.07 })
        for (const x of [r.x, r.x + r.w])
          for (const y of [r.y, r.y + r.h]) g.rect(x - 0.085, y - 0.085, 0.17, 0.17).fill(accent)
      }
      if (errors.has(e.id))
        g.roundRect(r.x - 0.02, r.y - 0.02, r.w + 0.04, r.h + 0.04, 0.12).stroke({ width: 0.1, color: danger })
      if (!d) continue
      if (isWire(e.definitionId)) {
        if (props().layer && props().layer !== (e.definitionId.startsWith('pipe') ? 2 : 1)) continue
        const item = d.slotItems.find((s) => s.count > 0)?.itemType
        if (item) {
          visible.add(e.id)
          const url = itemIconUrl(c, item),
            loaded = !!url && textures.has(url)
          let entry = cargoById.get(e.id)
          if (!entry || entry.item !== item || entry.loaded !== loaded || last?.es !== es) {
            entry?.node.destroy({ children: true })
            const node = cargoLayer.addChild(new Container())
            node
              .addChild(new Graphics())
              .circle(r.x + 0.5, r.y + 0.5, 0.36)
              .fill(0x18232d)
              .stroke({ color: 0xffffff, width: 0.04 })
            sprite(node, url, r.x + 0.21, r.y + 0.21, 0.58, 0.58)
            entry = { node, item, loaded, inlet: steps[ports(c, e).find((t) => t.input)!.dir] }
            cargoById.set(e.id, entry)
          }
          entry.node.position.set(0, 0)
          if (props().playing && incoming.has('device:' + e.id) && !reduced.matches)
            motion.push({ node: entry.node, s: entry.inlet })
        }
      } else {
        const channels = Object.values(d.channelRecipes)
        const state = classifyDeviceTick(def, d, c, frame?.tickNumber ?? 0, e.config)

        if (state.kind === 'power' && !errors.has(e.id)) {
          g.roundRect(r.x + 0.02, r.y + 0.02, r.w - 0.04, r.h - 0.04, 0.13).stroke({
            color: danger,
            width: 0.065,
            alpha: 0.86,
          })
        } else if (state.kind === 'blocked' && !errors.has(e.id)) {
          g.roundRect(r.x + 0.02, r.y + 0.02, r.w - 0.04, r.h - 0.04, 0.13).stroke({
            color: blockedTint,
            width: 0.065,
            alpha: 0.9,
          })
        } else if (state.kind === 'starved' && !errors.has(e.id)) {
          g.roundRect(r.x + 0.02, r.y + 0.02, r.w - 0.04, r.h - 0.04, 0.13).stroke({
            color: gold,
            width: 0.048,
            alpha: 0.72,
          })
        } else if (state.kind === 'full' && !errors.has(e.id)) {
          g.roundRect(r.x + 0.02, r.y + 0.02, r.w - 0.04, r.h - 0.04, 0.13).stroke({
            color: blockedTint,
            width: 0.056,
            alpha: 0.82,
          })
        }

        const active = channels.find((ch) => ch?.isProgressing && ch.desiredSeconds > 0)
        if (active && r.w >= 2) {
          const bar = r.w - 0.56
          const y = r.y + r.h - 0.2
          const ratio = Math.min(1, active.progressSeconds / active.desiredSeconds)
          g.roundRect(r.x + 0.28, y, bar, 0.13, 0.05)
            .fill(0x0b1218)
            .stroke({ color: 0x3b4a57, width: 0.025 })
          if (ratio > 0) g.roundRect(r.x + 0.28, y, Math.max(0.1, bar * ratio), 0.13, 0.05).fill(accent)
        }

        const bx = r.x + r.w - 0.26,
          by = r.y + 0.26
        if (state.kind === 'power') {
          const rad = Math.min(0.24, Math.min(r.w, r.h) * 0.22)
          g.circle(bx, by, rad).fill(danger).stroke({ color: 0x10171d, width: 0.05 })
          drawBoltGlyph(g, bx, by, rad)
        } else if (state.kind === 'blocked' || state.kind === 'full') {
          const rad = Math.min(0.24, Math.min(r.w, r.h) * 0.22)
          g.circle(bx, by, rad).fill(blockedTint).stroke({ color: 0x10171d, width: 0.05 })
          drawExclamationGlyph(g, bx, by, rad)
        } else if (state.kind === 'starved') {
          const rad = Math.min(0.21, Math.min(r.w, r.h) * 0.19)
          g.circle(bx, by, rad).fill(gold).stroke({ color: 0x10171d, width: 0.045 })
          drawExclamationGlyph(g, bx, by, rad)
        } else {
          const dotColor = state.kind === 'active' ? accent : 0x738896
          g.circle(bx, by, 0.145).fill(dotColor).stroke({ color: 0x10171d, width: 0.045 })
        }
      }
    }

    for (const [id, { node }] of cargoById) {
      if (!visible.has(id)) {
        node.destroy({ children: true })
        cargoById.delete(id)
      }
    }

    if (motion.length) {
      const start = performance.now(),
        duration = 1000 / c.standardTickRate / props().speed
      function move(now: number) {
        const t = Math.max(0, 1 - (now - start) / duration)
        for (const { node, s } of motion) node.position.set(s.x * t, s.y * t)
        if (t > 0) animation = requestAnimationFrame(move)
        draw()
      }
      move(start)
    } else draw()
  }

  const loading = new Set<string>()
  function preload(urls: (string | undefined)[], full: boolean, forBadges = false) {
    const missing = [...new Set(urls)].filter(
      (url): url is string => !!url && !textures.has(url) && !loading.has(url),
    )
    if (!missing.length) return
    void Promise.allSettled(
      missing.map(async (url) => {
        loading.add(url)
        try {
          textures.set(url, await loadTexture(url))
        } finally {
          loading.delete(url)
        }
      }),
    ).then(() => {
      if (destroyed) return
      if (full) paint()
      if (forBadges || full) paintBadges()
      if (full) paintDiff()
      highlight()
      preview()
      draw()
    })
  }

  function conflictReason(e: Entity, moving: Set<string>): string {
    const { c, es, region, tool } = props()
    if (!allowed(c, e, region)) {
      const d = c.defs[e.definitionId]
      if (d.tags.includes('InnerRingNotAllowed')) return '须放置在外圈区域'
      return '超出允许建造范围'
    }
    const spaceIssue = region ? spacing(c, e, es) : undefined
    if (spaceIssue) return spaceIssue
    for (const k of occupancy(c, [e]).keys()) {
      const clash = occupied
        .get(k)
        ?.some(
          (other) =>
            (tool === 'paste' || !moving.has(other.id)) &&
            !allowsOverlap(c, e, other) &&
            !allowsOverlap(c, other, e),
        )
      if (clash) return '位置已被占用'
    }
    return ''
  }

  function setTip(tip: GhostTip | undefined) {
    const k = tip ? `${tip.text}|${Math.round(tip.x / 4)}|${Math.round(tip.y / 4)}|${tip.error}` : ''
    if (k === lastTipKey) return
    lastTipKey = k
    onGhostTip(tip)
  }

  function updateHover(next: string | undefined) {
    if (hoveredId === next) return
    hoveredId = next
    onHoverEntity(next)
    props().onHoverChange?.(next)
    paintRanges()
    paintLinks()
  }

  function refresh() {
    const p = props()
    const esChanged = last?.es !== p.es
    const regionChanged = last?.region !== p.region
    if (esChanged || regionChanged) {
      occupied = occupancy(p.c, [...p.es, ...(p.region?.builtinEntities ?? [])])
      preload(
        [
          'logistics.webp',
          ...[...p.es, ...(p.region?.builtinEntities ?? [])].map((e) => icon(p.c, e.definitionId, 'sprites')),
        ],
        true,
      )
      paintRegions()
    }
    if (p.c.defs[p.tool]) {
      preload([icon(p.c, p.tool, 'sprites')], false)
    }
    if (p.frame && last?.frame !== p.frame) {
      preload(
        p.es
          .filter((e) => isWire(e.definitionId))
          .map((e) => {
            const item = p.frame?.devices[e.id]?.slotItems.find((s) => s.count > 0)?.itemType
            return item ? itemIconUrl(p.c, item) : undefined
          }),
        false,
      )
    }
    if (esChanged || regionChanged || last?.layer !== p.layer) paint()
    if (
      esChanged ||
      last?.frame !== p.frame ||
      last?.links !== p.links ||
      last?.overlayIcons !== p.overlayIcons
    ) {
      paintBadges()
    }
    if (
      esChanged ||
      last?.power !== p.power ||
      last?.selected !== p.selected ||
      last?.tool !== p.tool
    ) {
      paintRanges()
      paintLinks()
    }
    if (esChanged || last?.heat !== p.heat) {
      heatLayer.clear()
      if (p.heat) for (const e of p.es) {
        const color = p.heat.get(e.id)
        if (color === undefined) continue
        const r = rect(p.c, e)
        heatLayer.roundRect(r.x, r.y, r.w, r.h, 0.1).fill({color, alpha: 0.62})
      }
      draw()
    }
    if (last?.ghostDiff !== p.ghostDiff) {
      if (p.ghostDiff) {
        preload(
          [...p.ghostDiff.deleted, ...p.ghostDiff.moved.map((m) => m.entityA)].map((e) =>
            icon(p.c, e.definitionId, 'sprites'),
          ),
          false,
        )
      }
      paintDiff()
      draw()
    } else if (esChanged && p.ghostDiff) {
      paintDiff()
      draw()
    }
    if (
      last?.highlightSegment !== p.highlightSegment ||
      last?.highlightChain !== p.highlightChain ||
      esChanged
    ) {
      paintSegment(1)
      paintChain(1)
      syncPulseLoop()
      draw()
    }
    if (last?.focus !== p.focus || last?.yaw !== p.yaw) fit(p.focus.id)
    if (
      last?.playing !== p.playing ||
      last?.frame !== p.frame ||
      last?.layer !== p.layer ||
      last?.selected !== p.selected ||
      last?.warnings !== p.warnings ||
      esChanged
    ) {
      highlight()
    }
    if (last?.tool !== p.tool) {
      drag = undefined
      hover.clear()
      clear(hoverSprites)
      node.style.cursor = p.tool === 'select' ? 'grab' : 'crosshair'
      if (p.tool !== 'select') updateHover(undefined)
    }
    if (
      last?.tool !== p.tool ||
      last?.turn !== p.turn ||
      esChanged ||
      last?.focus !== p.focus ||
      last?.yaw !== p.yaw ||
      last?.stamp !== p.stamp
    ) {
      preview()
      draw()
    }
    last = p
  }

  function preview() {
    hover.clear()
    clear(hoverSprites)
    ghost = []
    issue = ''
    if (!pointer) {
      setTip(undefined)
      updateHover(undefined)
      return
    }
    const { tool, c, turn, es, region } = props(),
      q = cell(project(pointer, cam))

    if (!drag && tool === 'select') {
      const here = pick(q).filter((e) => !region?.builtinEntities.includes(e))
      const top =
        here.find((t) => t.definitionId === pump) ??
        here.find((t) => !isWire(t.definitionId)) ??
        here[0]
      updateHover(top?.id)
      if (top) {
        const r = rect(c, top)
        hover
          .roundRect(r.x - 0.03, r.y - 0.03, r.w + 0.06, r.h + 0.06, 0.14)
          .fill({ color: aqua, alpha: 0.07 })
          .stroke({ color: aqua, width: 0.055, alpha: 0.9 })
      }
      setTip(undefined)
      return
    }

    updateHover(undefined)
    if (drag?.kind === 'box') {
      hover
        .rect(
          Math.min(q.x, drag.start.x),
          Math.min(q.y, drag.start.y),
          Math.abs(q.x - drag.start.x) + 1,
          Math.abs(q.y - drag.start.y) + 1,
        )
        .fill({ color: accent, alpha: 0.14 })
        .stroke({ width: 0.045, color: accent })
    } else if (drag?.kind === 'drag') {
      const ids = drag.ids,
        delta = diff(q, drag.start)
      if (delta.x || delta.y)
        ghost = es.filter((e) => ids.includes(e.id)).map((e) => ({ ...e, position: add(e.position, delta) }))
    } else if (drag?.kind === 'wire') {
      try {
        ghost = route(c, occupied, drag.start, q, tool === 'pipe', turn % 180 !== 0)
      } catch (err) {
        issue = (err as Error).message
      }
    } else if (!drag && props().stamp && (tool === 'paste' || tool === 'move')) {
      const stamp = props().stamp!,
        b = bounds(c, stamp)
      ghost = stamp.map((e) => ({ ...e, position: add(e.position, { x: q.x - b.x, y: q.y - b.y }) }))
    } else if (!drag && c.defs[tool]) {
      ghost = [snapResource(c, snap(c, occupied, create(tool, q, turn)), es, region)]
    }

    const moving = new Set(ghost.map((e) => e.id))
    let firstError = issue
    for (const e of ghost) {
      const r = rect(c, e)
      const reason = conflictReason(e, moving)
      if (reason && !firstError) firstError = reason
      const tint = reason ? danger : accent
      if (!isWire(e.definitionId) && e.definitionId !== vent) {
        const url = icon(c, e.definitionId, 'sprites')
        sprite(
          hoverSprites,
          url,
          r.x + 0.06,
          r.y + 0.06,
          r.w - 0.12,
          r.h - 0.12,
          e.rotation + spriteFlip(url, e.definitionId),
          0.74,
          reason ? 0xff988a : 0xffffff,
        )
      }
      hover
        .roundRect(r.x + 0.02, r.y + 0.02, r.w - 0.04, r.h - 0.04, 0.12)
        .fill({ color: tint, alpha: reason ? 0.34 : 0.2 })
        .stroke({ color: tint, width: 0.06 })
      for (const t of ports(c, e))
        arrow(
          hover,
          t.cell.x + 0.5 + steps[t.dir].x * 0.35,
          t.cell.y + 0.5 + steps[t.dir].y * 0.35,
          t.input ? (t.dir + 2) % 4 : t.dir,
          0.12,
          0xffffff,
        )
    }

    paintRanges()
    if (firstError) {
      setTip({ text: firstError, x: pointer.x, y: pointer.y, error: true })
    } else if (drag?.kind === 'wire' && ghost.length > 1) {
      setTip({ text: `${ghost.length} 格 · R 切换转弯`, x: pointer.x, y: pointer.y, error: false })
    } else {
      setTip(undefined)
    }
  }

  const screen = (e: MouseEvent) => {
    const r = node.getBoundingClientRect()
    return {
      x: ((e.clientX - r.left) * app.screen.width) / (r.width || 1),
      y: ((e.clientY - r.top) * app.screen.height) / (r.height || 1),
    }
  }

  node.onwheel = (e) => {
    e.preventDefault()
    zoom(e.deltaY < 0 ? 1.14 : 1 / 1.14, screen(e))
    if (pointer) {
      preview()
      draw()
    }
  }
  node.oncontextmenu = (e) => e.preventDefault()

  node.onpointerdown = (e) => {
    node.setPointerCapture(e.pointerId)
    pointer = screen(e)
    const start = cell(project(pointer, cam)),
      { tool, selected, setSelection } = props()
    const here = pick(start).filter((item) => !props().region?.builtinEntities.includes(item)),
      hit =
        here.some((t) => t.definitionId === vent) && here.some((t) => t.definitionId === pump)
          ? here.filter((t) => t.definitionId === (e.altKey ? vent : pump))
          : here,
      id = hit[(hit.findIndex((t) => selected.includes(t.id)) + 1) % hit.length]?.id

    if (e.button === 2) {
      drag = {
        kind: 'rightPan',
        start,
        ids: selected,
        screen: pointer,
        cam,
        extend: false,
        hit: id,
      }
      return
    }
    if (e.button === 1) {
      drag = {
        kind: 'midPan',
        start,
        ids: selected,
        screen: pointer,
        cam,
        extend: false,
        hit: here[0]?.id,
      }
      return
    }
    const kind =
      tool === 'box'
        ? 'box'
        : tool === 'belt' || tool === 'pipe'
          ? 'wire'
          : tool === 'select'
            ? id && e.ctrlKey
              ? 'drag'
              : 'pan'
            : null
    if (!kind) {
      preview()
      props().place(ghost, tool === 'move', e.shiftKey)
      return
    }
    let ids = selected
    if (kind === 'drag' && id) {
      ids = e.shiftKey
        ? selected.includes(id)
          ? selected.filter((k) => k !== id)
          : [...selected, id]
        : selected.includes(id)
          ? selected
          : [id]
      setSelection(ids)
    }
    drag = {
      kind,
      start,
      ids,
      screen: pointer,
      cam,
      extend: e.shiftKey,
      hit: e.button === 0 ? id : undefined,
    }
    preview()
    draw()
  }

  node.onpointermove = (e) => {
    pointer = screen(e)
    if (drag?.kind === 'pan' || drag?.kind === 'rightPan' || drag?.kind === 'midPan') {
      const delta = diff(pointer, drag.screen)
      if (!drag.moved && Math.hypot(delta.x, delta.y) < 5) return
      drag.moved = true
      node.style.cursor = 'grabbing'
      cam = { ...drag.cam, x: drag.cam.x + delta.x, y: drag.cam.y + delta.y }
      camera()
    } else {
      preview()
      draw()
    }
  }

  node.onpointerup = (e) => {
    if (!drag) return
    pointer = screen(e)
    const activeDrag = drag
    node.style.cursor = props().tool === 'select' ? 'grab' : 'crosshair'

    if (activeDrag.kind === 'rightPan') {
      drag = undefined
      if (!activeDrag.moved) {
        hover.clear()
        clear(hoverSprites)
        setTip(undefined)
        props().cancel()
        draw()
      }
      return
    }
    if (activeDrag.kind === 'midPan') {
      drag = undefined
      if (!activeDrag.moved && activeDrag.hit) {
        props().eyedrop(activeDrag.hit)
      }
      return
    }

    preview()
    const q = cell(project(pointer, cam))
    if (activeDrag.kind === 'box') {
      const a = activeDrag.start
      const ids = props()
        .es.filter((t) => {
          const r = rect(props().c, t)
          return (
            r.x <= Math.max(a.x, q.x) &&
            r.x + r.w > Math.min(a.x, q.x) &&
            r.y <= Math.max(a.y, q.y) &&
            r.y + r.h > Math.min(a.y, q.y)
          )
        })
        .map((t) => t.id)
      props().setSelection([...new Set([...(activeDrag.extend ? activeDrag.ids : []), ...ids])])
    } else if (activeDrag.kind === 'pan') {
      if (
        !activeDrag.moved &&
        e.button === 0 &&
        Math.hypot(pointer.x - activeDrag.screen.x, pointer.y - activeDrag.screen.y) < 5
      ) {
        const { hit, ids, extend } = activeDrag
        props().setSelection(
          !hit ? [] : !extend ? [hit] : ids.includes(hit) ? ids.filter((k) => k !== hit) : [...ids, hit],
        )
        const now = performance.now()
        if (hit && !extend && lastClick && lastClick.id === hit && now - lastClick.at < 360) {
          lastClick = undefined
          const target = props().es.find((item) => item.id === hit)
          if (target && !isWire(target.definitionId) && target.definitionId !== vent) {
            props().inspect(hit)
          }
        } else {
          lastClick = hit ? { id: hit, at: now } : undefined
        }
      }
    } else if (issue) props().notice(issue)
    else if (ghost.length) props().place(ghost, activeDrag.kind === 'drag', e.shiftKey)

    drag = undefined
    hover.clear()
    clear(hoverSprites)
    setTip(undefined)
    draw()
  }

  node.onpointercancel = () => {
    drag = undefined
    hover.clear()
    clear(hoverSprites)
    setTip(undefined)
    node.style.cursor = props().tool === 'select' ? 'grab' : 'crosshair'
    draw()
  }

  node.onpointerleave = () => {
    if (!drag) {
      pointer = undefined
      hover.clear()
      clear(hoverSprites)
      setTip(undefined)
      updateHover(undefined)
      draw()
    }
  }

  let destroyed = false
  const resize = new ResizeObserver(() => {
    const w = node.clientWidth,
      h = node.clientHeight
    if (!w || !h) return
    if (!drag) cam.x += (w - app.screen.width) / 2
    if (!drag) cam.y += (h - app.screen.height) / 2
    app.renderer.resize(w, h)
    camera()
  })
  resize.observe(node)
  refresh()
  return {
    refresh,
    fit,
    zoom,
    destroy() {
      destroyed = true
      cancelAnimationFrame(animation)
      cancelAnimationFrame(pulseAnim)
      cancelAnimationFrame(pendingDraw)
      resize.disconnect()
      tracks.forEach((t) => t.destroy(false))
      app.destroy(true, { children: true })
    },
  }
}

export function Board(p: Props) {
  const host = useRef<HTMLDivElement>(null),
    latest = useRef(p),
    api = useRef<ReturnType<typeof mount> | null>(null)
  const [zoom, setZoom] = useState(100),
    [error, setError] = useState(''),
    [hoverId, setHoverId] = useState<string>(),
    [ghostTip, setGhostTip] = useState<GhostTip>()

  useEffect(() => {
    latest.current = p
    api.current?.refresh()
  }, [p])

  useEffect(() => {
    const node = host.current!,
      app = new Application()
    let gone = false
    void app
      .init({
        width: node.clientWidth,
        height: node.clientHeight,
        background: 0x18222a,
        antialias: true,
        autoStart: false,
        resolution: Math.min(window.devicePixelRatio || 1, 2),
        preference: 'webgl',
      })
      .then(() => {
        if (gone) {
          app.destroy()
          return
        }
        node.appendChild(app.canvas)
        api.current = mount(app, node, () => latest.current, setZoom, setHoverId, setGhostTip)
      })
      .catch((err) => setError('无法启动 PixiJS · ' + err.message))
    return () => {
      gone = true
      api.current?.destroy()
    }
  }, [])

  const hovered = useMemo(() => {
    if (!hoverId || p.tool !== 'select') return undefined
    const e = p.es.find((item) => item.id === hoverId)
    if (!e) return undefined
    const def = p.c.defs[e.definitionId]
    if (!def) return undefined
    const snap = p.frame?.devices[e.id]
    const wire = isWire(e.definitionId)
    const badge = deviceBadgeItem(p.c, e, p.es, p.links, p.frame)
    const warnMsg = p.warnings.find((w) => w.id === e.id)?.message
    let stateText = ''
    let stateTone: 'good' | 'warn' | 'amber' | 'muted' = 'muted'
    let diagHint = ''
    if (warnMsg) {
      stateText = '⚠ 合规异常'
      stateTone = 'warn'
      diagHint = warnMsg
    } else if (snap) {
      const channels = Object.values(snap.channelRecipes)
      const state = classifyDeviceTick(def, snap, p.c, p.frame?.tickNumber ?? 0, e.config)
      if (state.kind === 'power') {
        stateText = snap.gridBlackout ? '地区停电' : snap.scheduledPowerCut ? '⚡ 计划断电' : '⚡ 超出供电范围'
        stateTone = 'warn'
        diagHint = snap.gridBlackout ? '点击顶部电网查看存电与发电缺口' : snap.scheduledPowerCut ? '检查设备的供电调试计划' : '点击左上角 ⚡ 检查范围，在附近补放供电桩'
      } else if (state.kind === 'blocked') {
        stateText = '⛔ 输出堵塞'
        stateTone = 'amber'
        diagHint = '下游出口已满或未连通，建议检查存货口或增设缓冲箱'
      } else if (state.kind === 'starved') {
        stateText = '⚠ 输入缺料'
        stateTone = 'amber'
        const missingNames = state.missingItemIds.slice(0, 4).map((id) => label(p.c, id)).join('、')
        diagHint = missingNames
          ? `缺少原料：${missingNames}，请检查上游供料或取货口绑定`
          : '输入槽空置，请检查上游供料或取货口绑定'
      } else if (state.kind === 'full') {
        stateText = '● 容器已满'
        stateTone = 'amber'
        diagHint = `储物槽位已满（${Math.round(state.fillRatio * 100)}%），请检查下游输出或扩充仓储`
      } else if (state.kind === 'active') {
        const ch = channels.find((x) => x?.isProgressing)
        stateText = ch?.desiredSeconds ? `● 运行中 ${ch.progressSeconds}/${ch.desiredSeconds}s` : '● 运行中'
        stateTone = 'good'
      } else if (wire) {
        const carry = snap.slotItems.find((s) => s.count > 0)
        stateText = carry?.itemType ? `${label(p.c, carry.itemType)} × ${carry.count}` : '空线'
        stateTone = carry ? 'good' : 'muted'
      } else {
        stateText = '待机'
      }
    } else if (e.definitionId === vent) {
      stateText = `${gases[String(e.config.itemId)] ?? '气体'} · ${Number(e.config.ratePerMin ?? 20)} / 分`
      stateTone = 'good'
    }
    const subItem =
      badge.itemId && !wire
        ? label(p.c, badge.itemId) + (badge.count !== undefined ? ` × ${badge.count}` : '')
        : ''
    return {
      e,
      def,
      wire,
      stateText,
      stateTone,
      diagHint,
      subItem,
    }
  }, [hoverId, p.tool, p.es, p.c, p.frame, p.links, p.warnings])

  return (
    <div className="board">
      <div className="absolute inset-0 touch-none" ref={host} data-testid="board" />
      {error && <div className="absolute inset-8">{error}</div>}
      {ghostTip && (
        <div
          className={'ghostTip ' + (ghostTip.error ? 'error' : '')}
          style={{ left: ghostTip.x + 18 + 'px', top: Math.max(12, ghostTip.y - 44) + 'px' }}
          aria-hidden="true"
        >
          {ghostTip.text}
        </div>
      )}
      {hovered && (
        <div
          className={
            'hoverHud ' +
            (hovered.stateTone === 'warn' ? 'fault' : hovered.stateTone === 'amber' ? 'blocked' : '')
          }
          aria-hidden="true"
        >
          <div className="row hoverHudTop">
            <strong>{label(p.c, hovered.e.definitionId)}</strong>
            <span className="hoverCoord">
              ({hovered.e.position.x}, {hovered.e.position.y})
            </span>
            {hovered.def.powerDemand > 0 && <span className="hoverPower">{hovered.def.powerDemand} kW</span>}
          </div>
          {(hovered.subItem || hovered.stateText) && (
            <div className="row hoverHudMeta">
              {hovered.subItem && <span className="hoverItem">{hovered.subItem}</span>}
              {hovered.stateText && (
                <span className={'hoverStatusPill ' + hovered.stateTone}>{hovered.stateText}</span>
              )}
            </div>
          )}
          {hovered.diagHint && <div className="hoverDiagHint">{hovered.diagHint}</div>}
          <div className="hoverHudFoot">
            {hovered.wire
              ? '按 E/Q 单击反向 · I 吸取'
              : hovered.e.definitionId === vent
                ? '单击调速与切气种 · 覆盖气泵采气'
                : '单击详情 · 双击内部 · I 吸取'}
          </div>
        </div>
      )}
      <div className="zoom row">
        <button
          className={p.yaw ? 'compassBtn active' : 'compassBtn'}
          title={p.yaw ? `当前视角 ${p.yaw * 90}°，点击回正（Ctrl+R 旋转）` : '正北视角 · Ctrl+R 旋转视角'}
          onClick={p.resetYaw}
        >
          <Compass style={{ transform: `rotate(${p.yaw * 90}deg)` }} />
          {p.yaw ? <span>{p.yaw * 90}°</span> : null}
        </button>
        <button title="缩小" onClick={() => api.current?.zoom(0.8)}>
          <Minus />
        </button>
        {zoom}%
        <button title="放大" onClick={() => api.current?.zoom(1.25)}>
          <Plus />
        </button>
        <button title="全图 Home" onClick={() => api.current?.fit()}>
          <Crosshair />
        </button>
      </div>
    </div>
  )
}
