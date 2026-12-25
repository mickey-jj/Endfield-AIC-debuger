import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { Blueprint, Catalog } from '../../api/model'
import {
  GetWorkspaceDefaultsMessage,
  DiagnoseWorkspaceMessage,
  SimulateWorkspaceMessage,
} from '../../apis/workspace/messages'
import { GetPresetsMessage } from '../../apis/presets/GetPresetsMessage'
import { ImportLayoutMessage } from '../../apis/simulation/messages'
import { RegionalReport } from './RegionalReport'
import { demonstration } from './cases'
import type { Preset } from '../../apis/presets/GetPresetsMessage'
import { label } from './catalog'
type Data<T extends { send: () => Promise<unknown> }> = Awaited<ReturnType<T['send']>>
export function Experiments({
  c,
  close,
  open,
  demo,
  deploy,
}: {
  c: Catalog
  close: () => void
  open: (d: Blueprint, w: string[]) => void
  demo: (d: Blueprint, seconds: number, speed: number, w: string[]) => void
  deploy: (d: Blueprint) => void
}) {
  const [tab, setTab] = useState(0),
    [seconds, setSeconds] = useState(30)
  const [defaults, setDefaults] = useState<Data<GetWorkspaceDefaultsMessage>>()
  const [presets, setPresets] = useState<Data<GetPresetsMessage>>()
  const [ws, setWS] = useState<Data<SimulateWorkspaceMessage>>()
  const [status, setStatus] = useState('加载中…'),
    [busy, setBusy] = useState(true)
  const [tech, setTech] = useState(false),
    [selected, pick] = useState(0),
    [page, turn] = useState(0)
  const list = tech ? presets?.techLab : presets?.modularLines
  const example = list?.[selected]
  const seq = useRef(0)
  const workspace = defaults?.workspace
  async function task(action: (revision: number) => Promise<void>) {
    const id = ++seq.current
    setBusy(true)
    setStatus('')
    try {
      await action(id)
    } catch (err) {
      if (seq.current === id) setStatus((err as Error).message)
    } finally {
      if (seq.current === id) setBusy(false)
    }
  }
  useEffect(() => {
    void task(async () => {
      setDefaults(await new GetWorkspaceDefaultsMessage().send())
      setPresets(await new GetPresetsMessage().send())
    })
    return () => {
      seq.current++
    }
  }, [])
  function convert(layout: unknown) {
    void task(async (id) => {
      const r = await new ImportLayoutMessage(layout).send()
      if (seq.current === id) open(r.blueprint, r.warnings)
    })
  }
  function present(entry: Preset, speed: number) {
    void task(async (id) => {
      const r = await new ImportLayoutMessage(entry.layout).send()
      if (seq.current !== id) return
      if (!speed) deploy(r.blueprint)
      else demo(demonstration(c, r.blueprint, entry), entry.options.seconds, speed, r.warnings)
    })
  }
  function run() {
    if (!Number.isInteger(seconds) || seconds < 2 || seconds > 536870911) {
      setStatus('请输入 2 至 536870911 秒的整数')
      return
    }
    void task(async (id) => {
      setWS(undefined)
      if (!workspace) return
      const diag = await new DiagnoseWorkspaceMessage(workspace, id).send()
      if (diag.verdict === 'Rejected') {
        const all = [...diag.globalIssues, ...Object.values(diag.baseDiagnoses).flatMap((d) => d.issues)]
        setStatus('诊断拒绝 · ' + all.map((x) => x.message).join(' / '))
        return
      }
      const result = await new SimulateWorkspaceMessage(workspace, seconds, id).send()
      if (result.globalIssues.length || result.verdict === 'Rejected')
        setStatus(result.verdict + ' · ' + result.globalIssues.map((x) => x.message).join(' / '))
      if (result.verdict !== 'Rejected') setWS(result)
    })
  }
  return (
    <div className="shade" onClick={close}>
      <div className="dialog labs" role="dialog" onClick={(e) => e.stopPropagation()}>
        <div className="head row">
          实验室
          <button className="ml-auto" onClick={close}>
            <X />
          </button>
        </div>
        <div className="tabs row">
          {['多基地', '模块与赤石科技'].map((t, i) => (
            <button
              key={t}
              disabled={busy}
              onClick={() => {
                setTab(i)
                setStatus('')
                setSeconds(30)
                setWS(undefined)
              }}
              className={tab === i ? 'on' : ''}
            >
              {t}
            </button>
          ))}
        </div>
        {tab === 0 && (
          <div className="row flex-wrap">
            <input
              type="number"
              aria-label="实验时长"
              disabled={busy}
              value={seconds || ''}
              onChange={(e) => {
                setSeconds(+e.target.value)
                setWS(undefined)
              }}
            />
            秒
            {[60, 3600, 86400, 864000].map((n, i) => (
              <button
                disabled={busy}
                key={n}
                onClick={() => {
                  setSeconds(n)
                  setWS(undefined)
                }}
              >
                {['1 分', '1 小时', '1 天', '10 天'][i]}
              </button>
            ))}
            <button className="primary" disabled={busy || !workspace} onClick={run}>
              诊断并运行
            </button>
          </div>
        )}
        {busy && <p>正在计算…</p>}
        {status && (
          <p role="alert" className="warn">
            {status}
          </p>
        )}
        <div className="scroll">
          {tab === 0 && workspace && (
            <>
              <p>{workspace.name} · 按基地顺序结转共享仓。打开单个基地会转换为独立副本。</p>
              {ws && <RegionalReport c={c} ws={ws} workspace={workspace} />}
              {workspace.bases.map((b, i) => (
                <div key={b.id} className="blockrow">
                  <div className="row justify-between">
                    {b.name}
                    {ws?.bases[i] && (
                      <span>
                        {ws.bases[i].powerLoadKw} kW · 堵塞 {ws.bases[i].blockedCount}
                      </span>
                    )}
                    <button disabled={busy} onClick={() => convert(b.layout)}>
                      打开副本
                    </button>
                  </div>
                  {ws?.bases[i]?.diagnosis.issues.map((issue, j) => (
                    <p key={j}>{issue.message}</p>
                  ))}
                </div>
              ))}
              <h3>共享仓期初</h3>
              {Object.entries(workspace.sharedWarehouse.stock).map(([item, n]) => (
                <label className="row blockrow" key={item}>
                  {label(c, item)}
                  <input
                    type="number"
                    min={0}
                    disabled={busy}
                    value={n}
                    onChange={(ev) => {
                      const stock = {
                        ...workspace.sharedWarehouse.stock,
                        [item]: Math.max(0, Math.floor(+ev.target.value)),
                      }
                      if (defaults)
                        setDefaults({
                          ...defaults,
                          workspace: {
                            ...workspace,
                            sharedWarehouse: { ...workspace.sharedWarehouse, stock },
                          },
                        })
                      setWS(undefined)
                    }}
                  />
                </label>
              ))}
            </>
          )}
          {tab === 1 && example && (
            <div className="casebook">
              <div>
                <div className="row innerTabs">
                  {['配平模块', '赤石科技'].map((title, i) => (
                    <button
                      key={i}
                      className={tech === !!i ? 'on' : ''}
                      onClick={() => {
                        setTech(!!i)
                        pick(0)
                        turn(0)
                      }}
                    >
                      {title}
                    </button>
                  ))}
                </div>
                {list?.map((entry, i) => (
                  <button
                    className={'libraryRow ' + (i === selected ? 'good' : '')}
                    key={entry.id}
                    onClick={() => {
                      pick(i)
                      turn(0)
                    }}
                  >
                    {entry.title}
                  </button>
                ))}
              </div>
              <div>
                <strong>
                  {example.title}　{example.footprintText}
                </strong>
                <p>{example.subtitle}</p>
                <div className="row innerTabs">
                  {['工作原理', '观察要点', '实战用途'].map((title, i) => (
                    <button key={i} className={page === i ? 'on' : ''} onClick={() => turn(i)}>
                      {title}
                    </button>
                  ))}
                </div>
                {page === 0 ? (
                  <>
                    <p>{example.principle}</p>
                    <p>{example.howItWorks}</p>
                  </>
                ) : page === 1 ? (
                  <>
                    <p>原案例目标 · {example.rateText}</p>
                    <p>{example.whatToObserve}</p>
                  </>
                ) : (
                  <>
                    <p>{example.useCases}</p>
                    <p>{example.risks}</p>
                  </>
                )}
                <div className="row flex-wrap">
                  {[10, 100].map((n) => (
                    <button disabled={busy} key={n} className="primary" onClick={() => present(example, n)}>
                      {n}× {n === 10 ? '演示' : '验证'}
                    </button>
                  ))}
                  <button disabled={busy} onClick={() => present(example, 0)}>
                    部署到画布
                  </button>
                  <button disabled={busy} onClick={() => convert(example.layout)}>
                    打开原图
                  </button>
                </div>
                <p>演示副本补充供电和取货来源，按 dense 原生速率运行。原案例目标供对照。</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
