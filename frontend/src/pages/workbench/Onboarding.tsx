import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Keyboard,
  Minimize2,
  Play,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react'

export type GuideSignals = {
  simulated: boolean
  scrubbed: boolean
  inspected: boolean
  built: boolean
  visualized: boolean
  analyzed: boolean
}

export type GuideActions = {
  runSimulation: () => void
  focusSampleDevice: () => void
  openCatalog: () => void
  toggleOverlay: () => void
  openReport: () => void
}

type Step = {
  id: keyof GuideSignals
  tag: string
  title: string
  body: string
  keys: string[]
  selector: string
  fallbackSelector?: string
  preferPlace: 'bottom' | 'top' | 'canvas-top'
  actionLabel?: string
  action?: (actions: GuideActions) => void
}

const STEPS: Step[] = [
  {
    id: 'simulated',
    tag: '01/06 · 启动',
    title: '运行产线仿真',
    body: '点击上方「运行仿真」，实时观察原料流经精炼炉与粉碎机。',
    keys: [],
    selector: 'header .primary',
    preferPlace: 'bottom',
    actionLabel: '立即运行',
    action: (a) => a.runSimulation(),
  },
  {
    id: 'scrubbed',
    tag: '02/06 · 节拍',
    title: '控制回放节拍',
    body: '按空格暂停、拖动时间轴或切倍速，逗号/句号逐拍检查。',
    keys: ['空格', ',', '.'],
    selector: '.studio footer',
    fallbackSelector: '.modeBar button:nth-child(2)',
    preferPlace: 'top',
  },
  {
    id: 'inspected',
    tag: '03/06 · 透视',
    title: '检视设备与内部',
    body: '单击任意机器查看运行状态，双击直接打开「设备内部」配置槽位。',
    keys: ['单击', '双击内部'],
    selector: '.board canvas',
    preferPlace: 'canvas-top',
    actionLabel: '聚焦精炼炉',
    action: (a) => a.focusSampleDevice(),
  },
  {
    id: 'built',
    tag: '04/06 · 搭建',
    title: '快捷建造与吸管',
    body: '用下方建造栏或按 Z 开目录、1–6 快捷槽、Shift 连放、I 吸取。',
    keys: ['Z', '1–6', 'Shift', 'I'],
    selector: '.studio .dock',
    fallbackSelector: '.modeBar button:nth-child(1)',
    preferPlace: 'top',
    actionLabel: '打开目录',
    action: (a) => a.openCatalog(),
  },
  {
    id: 'visualized',
    tag: '05/06 · 物流',
    title: '供电覆盖与透视',
    body: '点上方供电按钮查范围、透视按钮切产物图标、F2 切传送带/管道分层。',
    keys: ['E', 'Q', 'Alt', 'F2'],
    selector: '.studio .utility',
    preferPlace: 'bottom',
    actionLabel: '切换透视',
    action: (a) => a.toggleOverlay(),
  },
  {
    id: 'analyzed',
    tag: '06/06 · 进阶',
    title: '诊断分析与并行压测',
    body: '点「分析」看产线瓶颈与物料总表；顶栏「并行压测」可做多基地参数扫描与混沌压测。',
    keys: ['F10', 'F1', '?'],
    selector: '.modeBar',
    preferPlace: 'bottom',
    actionLabel: '打开分析',
    action: (a) => a.openReport(),
  },
]

export const GUIDE_STORAGE_KEY = 'aic.guide.v1'

export type GuideMode = 'open' | 'minimized' | 'dismissed'

export function readGuideMode(): GuideMode {
  try {
    const v = localStorage.getItem(GUIDE_STORAGE_KEY)
    if (v === 'done' || v === 'dismissed') return 'dismissed'
    if (v === 'minimized') return 'minimized'
  } catch {}
  return 'open'
}

export function writeGuideMode(mode: GuideMode | 'done') {
  try {
    localStorage.setItem(GUIDE_STORAGE_KEY, mode)
  } catch {}
}

type RectBox = { left: number; top: number; width: number; height: number }

function measureTarget(selector: string, fallbackSelector?: string): RectBox | null {
  for (const sel of [selector, fallbackSelector]) {
    if (!sel || sel === '.board canvas') continue
    const el = document.querySelector<HTMLElement>(sel)
    if (!el) continue
    const r = el.getBoundingClientRect()
    if (r.width >= 2 && r.height >= 2) {
      return { left: r.left, top: r.top, width: r.width, height: r.height }
    }
  }
  return null
}

function computeAnchor(
  target: RectBox | null,
  preferPlace: Step['preferPlace'],
  cardW: number,
  cardH: number,
): { left: number; top: number; place: 'bottom' | 'top' | 'none'; arrowX: number } {
  const rootW = window.innerWidth
  const rootH = window.innerHeight
  const margin = 14
  const gap = 12
  const stage = document.querySelector<HTMLElement>('.stage')
  const sr = stage?.getBoundingClientRect()
  const minX = sr ? sr.left + margin : margin
  const maxX = sr ? Math.max(minX, sr.right - cardW - margin) : rootW - cardW - margin
  const stageTop = sr ? sr.top : 56

  if (preferPlace === 'canvas-top' || !target) {
    const left = maxX
    const top = Math.max(margin, stageTop + 56)
    return { left, top, place: 'none', arrowX: cardW / 2 }
  }

  const targetCx = target.left + target.width / 2
  let place: 'bottom' | 'top' = preferPlace
  if (place === 'bottom' && target.top + target.height + gap + cardH > rootH - margin) {
    place = 'top'
  } else if (place === 'top' && target.top - gap - cardH < margin) {
    place = 'bottom'
  }

  const rawLeft = targetCx - cardW / 2
  const left = Math.max(minX, Math.min(maxX, rawLeft))
  const rawTop = place === 'bottom' ? target.top + target.height + gap : target.top - cardH - gap
  const top = Math.max(margin, Math.min(rootH - cardH - margin, rawTop))
  const inSpan = targetCx >= left + 16 && targetCx <= left + cardW - 16
  const arrowX = Math.max(24, Math.min(cardW - 24, targetCx - left))
  return { left, top, place: inSpan ? place : 'none', arrowX }
}

export function GuidePanel({
  mode,
  setMode,
  step,
  setStep,
  signals,
  actions,
  openHelp,
  suppressSpotlight = false,
}: {
  mode: GuideMode
  setMode: (m: GuideMode) => void
  step: number
  setStep: (n: number) => void
  signals: GuideSignals
  actions: GuideActions
  openHelp: () => void
  suppressSpotlight?: boolean
}) {
  const [celebrating, setCelebrating] = useState(false)
  const [targetBox, setTargetBox] = useState<RectBox | null>(null)
  const cardRef = useRef<HTMLElement>(null)
  const [cardSize, setCardSize] = useState({ w: 308, h: 154 })

  const finished = step >= STEPS.length
  const current = STEPS[Math.min(step, STEPS.length - 1)]
  const completedCount = STEPS.filter((s) => signals[s.id]).length
  const currentDone = !finished && signals[current.id]

  useEffect(() => {
    if (mode !== 'open' || finished || !currentDone) {
      setCelebrating(false)
      return
    }
    setCelebrating(true)
    const timer = window.setTimeout(() => {
      setCelebrating(false)
      const next = step + 1
      setStep(next)
      if (next >= STEPS.length) writeGuideMode('done')
    }, 900)
    return () => window.clearTimeout(timer)
  }, [mode, finished, currentDone, step, setStep])

  useEffect(() => {
    if (mode !== 'open' || finished) {
      setTargetBox(null)
      return
    }
    let alive = true
    function sync() {
      if (!alive) return
      setTargetBox(measureTarget(current.selector, current.fallbackSelector))
    }
    sync()
    const timer = window.setInterval(sync, 260)
    window.addEventListener('resize', sync)
    return () => {
      alive = false
      window.clearInterval(timer)
      window.removeEventListener('resize', sync)
    }
  }, [mode, finished, current.selector, current.fallbackSelector])

  useLayoutEffect(() => {
    const el = cardRef.current
    if (!el) return
    setCardSize({ w: el.offsetWidth || 308, h: el.offsetHeight || 154 })
  }, [mode, step, finished, celebrating])

  if (mode === 'dismissed') return null

  if (mode === 'minimized') {
    return (
      <div className="guidePill row" aria-label="新手引导进度">
        <button
          type="button"
          className="guidePillMain"
          title="展开新手引导"
          onClick={() => {
            setMode('open')
            writeGuideMode('open')
          }}
        >
          <Sparkles />
          <span>
            引导 {Math.min(completedCount, STEPS.length)}/{STEPS.length}
          </span>
        </button>
        <button
          type="button"
          className="guidePillClose"
          title="关闭引导（可从顶栏帮助重新打开）"
          onClick={() => {
            setMode('dismissed')
            writeGuideMode('dismissed')
          }}
        >
          <X />
        </button>
      </div>
    )
  }

  if (suppressSpotlight) return null

  const anchor = computeAnchor(
    finished ? null : targetBox,
    finished ? 'canvas-top' : current.preferPlace,
    cardSize.w,
    cardSize.h,
  )
  const pad = 4

  return (
    <>
      {!finished && targetBox && (
        <div
          className="guideSpotlight"
          aria-hidden="true"
          style={{
            left: targetBox.left - pad + 'px',
            top: targetBox.top - pad + 'px',
            width: targetBox.width + pad * 2 + 'px',
            height: targetBox.height + pad * 2 + 'px',
          }}
        />
      )}
      <section
        ref={cardRef}
        className={'coachmark ' + (anchor.place !== 'none' ? 'place-' + anchor.place : '')}
        aria-label="新手引导"
        style={{
          left: anchor.left + 'px',
          top: anchor.top + 'px',
        }}
      >
        {anchor.place !== 'none' && (
          <span className="coachArrow" aria-hidden="true" style={{ left: anchor.arrowX + 'px' }} />
        )}
        <div className="coachHead row">
          <Sparkles className="guideAccent" />
          <span className="coachStepTag">{finished ? '引导完成' : current.tag}</span>
          <div className="guideProgress" aria-hidden="true">
            {STEPS.map((s, i) => (
              <button
                key={s.id}
                type="button"
                title={s.title}
                className={
                  'guideDot ' +
                  (signals[s.id] ? 'done ' : '') +
                  (!finished && i === step ? 'active' : '')
                }
                onClick={() => setStep(i)}
              />
            ))}
          </div>
          <button
            type="button"
            className="guideIconBtn ml-auto"
            title="收起为角标"
            onClick={() => {
              setMode('minimized')
              writeGuideMode('minimized')
            }}
          >
            <Minimize2 />
          </button>
          <button
            type="button"
            className="guideIconBtn"
            title="跳过引导（可随时从顶栏帮助重开）"
            onClick={() => {
              setMode('dismissed')
              writeGuideMode('dismissed')
            }}
          >
            <X />
          </button>
        </div>

        {finished ? (
          <div className="coachBody">
            <div className="coachTitle row">
              <CheckCircle2 className="guideDoneIcon" />
              <strong>已掌握核心工作流</strong>
            </div>
            <p>你已熟悉仿真回放、设备内部与产线诊断，现在可以自由改造武陵核心或在蓝图库挑战首墩完整产线。</p>
            <div className="coachFooter row">
              <button type="button" className="guideTryBtn" onClick={openHelp}>
                <Keyboard />
                快捷键
              </button>
              <button
                type="button"
                className="guideNextBtn ml-auto"
                onClick={() => {
                  setMode('dismissed')
                  writeGuideMode('done')
                }}
              >
                开始搭建
              </button>
            </div>
          </div>
        ) : (
          <div className="coachBody">
            <div className="coachTitle row">
              <strong>{current.title}</strong>
              {celebrating && (
                <span className="guideBadgeDone row">
                  <Check />
                  已完成
                </span>
              )}
            </div>
            <p>{celebrating ? '做得好，即将进入下一步…' : current.body}</p>
            {current.keys.length > 0 && (
              <div className="guideKeys row">
                {current.keys.map((k) => (
                  <kbd key={k}>{k}</kbd>
                ))}
              </div>
            )}
            <div className="coachFooter row">
              <button
                type="button"
                className="guideNavBtn"
                disabled={step === 0}
                title="上一步"
                onClick={() => setStep(Math.max(0, step - 1))}
              >
                <ChevronLeft />
              </button>
              {current.action && current.actionLabel && (
                <button type="button" className="guideTryBtn" onClick={() => current.action!(actions)}>
                  <Play />
                  {current.actionLabel}
                </button>
              )}
              <button
                type="button"
                className="guideNextBtn ml-auto"
                onClick={() => {
                  const next = step + 1
                  setStep(next)
                  if (next >= STEPS.length) writeGuideMode('done')
                }}
              >
                {step === STEPS.length - 1 ? '完成' : '下一步'}
                <ChevronRight />
              </button>
            </div>
          </div>
        )}
      </section>
    </>
  )
}

const SHORTCUT_GROUPS: { title: string; items: [string, string][] }[] = [
  {
    title: '镜头与选择',
    items: [
      ['左拖 / 右键拖 / 中键拖', '平滑平移画布'],
      ['鼠标滚轮 / Home', '以光标为中心缩放 / 一键全图'],
      ['Ctrl + R', '顺时针旋转视角 90°（点指北针回正）'],
      ['单击 / Shift + 单击', '选中设备 / 追加或取消多选'],
      ['双击设备', '直接打开「设备内部」配置槽位与物料'],
      ['X / Ctrl + A', '框选区域调试 / 全选当前图'],
    ],
  },
  {
    title: '搭建与高效操控',
    items: [
      ['Z / 1–6', '展开制造目录 / 选用快捷槽（悬停目录按数字绑定）'],
      ['Shift + 单击放置', '连续放置同款设备不退出工具'],
      ['I / 中键点设备', '吸管工具：直接吸取悬停设备及朝向'],
      ['E / Q', '铺设传送带 / 管道（单击已有线路原地反向）'],
      ['R / Tab', '旋转设备或切换转弯方向 / 切换液气工作模式'],
      ['Ctrl + 左拖 / M', '拖动移动设备 / 选区整体移动'],
      ['Ctrl + C / Ctrl + V', '复制选区（同步系统剪贴板）并放置 / 粘贴蓝图 JSON'],
      ['F / Delete / 右键', '收纳删除 / 短按右键取消当前工具'],
    ],
  },
  {
    title: '回放、断点与视觉透视',
    items: [
      ['空格', '播放或暂停仿真回放'],
      [', / .', '逐拍后退 / 逐拍前进（每拍 0.25 秒）'],
      ['F8', '从当前断点继续运行至下一个命中断点'],
      ['Alt（短按）', '开关画布信息透视（配方产物与物品图标）'],
      ['F2', '切换物流分层（全部 / 仅传送带 / 仅管道）'],
    ],
  },
  {
    title: '诊断与工程管理',
    items: [
      ['F10 / F1 / F9', '产线概览分析 / 蓝图库 / 实验室'],
      ['Ctrl + S', '保存完整草稿（有选区时保存局部模块）'],
      ['Ctrl + Shift + S', '另存整张蓝图，保留原稿'],
      ['Ctrl + Z / Ctrl + Y', '撤销 / 重做（最多 50 步）'],
      ['Alt + 单击气泵', '穿透选中泵下方的气矿以修改气种'],
      ['F11 / Esc', '切换全屏 / 关闭弹窗或退出工具'],
    ],
  },
]

export function ShortcutHelp({
  close,
  restartGuide,
}: {
  close: () => void
  restartGuide: () => void
}) {
  return (
    <div className="shade" onClick={close}>
      <div
        className="dialog helpDialog"
        role="dialog"
        aria-modal="true"
        aria-label="操作与快捷键速查"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="head row">
          <Keyboard />
          <b>操作指南与快捷键</b>
          <button
            type="button"
            className="primary"
            onClick={() => {
              close()
              restartGuide()
            }}
          >
            <RotateCcw />
            重新开始新手引导
          </button>
          <button type="button" title="关闭" onClick={close}>
            <X />
          </button>
        </div>
        <div className="scroll helpGrid">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title} className="helpSection">
              <h3>{group.title}</h3>
              {group.items.map(([key, desc]) => (
                <div key={key} className="helpRow row">
                  <kbd>{key}</kbd>
                  <span>{desc}</span>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
