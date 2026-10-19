/**
 * パイプライン画面: 左に分類ごとの流れ図（ステップのカード）、右に選んだステップの詳細。
 * 状態（ステップの構成・実行の状態）は App から受け取り、ここでは並べて表示するだけ。
 */
import { useEffect, useMemo, useState } from 'react'
import { api, errMsg } from '../api'
import { StepCard } from '../components/pipeline/StepCard'
import { StepDetail } from '../components/pipeline/StepDetail'
import type { DetailTab } from '../constants'
import type { RunSnapshot } from '../types'
import type { LiveField } from '../useRun'
import { stepSignature, type usePipeline } from '../usePipeline'
import s from '../App.module.css'

interface Props {
  pipe: ReturnType<typeof usePipeline>
  run: RunSnapshot | null
  liveFields: Record<string, LiveField>
  runSigs: Record<string, string>       // 実行したときの各ステップの設定（「変更あり」の判定用）
  selected: string | null
  setSelected: (uid: string | null) => void
  tab: DetailTab
  setTab: (t: DetailTab | ((t: DetailTab) => DetailTab)) => void
  onRunUpTo: (uid: string) => void      // 指定したステップまでを実行
}

export function PipelinePage({ pipe, run, liveFields, runSigs, selected, setSelected, tab, setTab, onRunUpTo }: Props) {
  const { catalog, defs, steps } = pipe
  const [datasets, setDatasets] = useState<{ path: string; samples: number }[]>([])
  const [targetCols, setTargetCols] = useState<string[]>([])
  const state = useMemo(() => new Map((run?.steps ?? []).map((x) => [x.uid, x])), [run])
  const running = run?.status === 'running'

  useEffect(() => { api.datasets().then((d) => setDatasets(d.datasets)).catch(() => {}) }, [])
  // 目的変数の候補（読込フォルダの最初の CSV の列）
  useEffect(() => {
    if (pipe.root) api.scan(pipe.root).then((r) => setTargetCols(r.columns)).catch(() => setTargetCols([]))
  }, [pipe.root])

  if (!catalog) return null
  const selCfg = steps.find((x) => x.uid === selected) ?? null
  const selDef = selCfg ? defs.get(selCfg.key) : undefined

  async function makeDemo(uid: string, samples: number, points: number) {
    try {
      const r = await api.demo(samples, points)
      pipe.setParam(uid, 'root', r.root)
      setDatasets((await api.datasets()).datasets)
    } catch (e) { pipe.setError(errMsg(e)) }
  }

  return (
    <div className={s.main}>
      <aside className={s.flow}>
        {catalog.categories.map((c, ci) => {
          const inCat = steps.filter((x) => defs.get(x.key)?.category === c.key)
          // 「1 つまで」の手法（読込・分割など）は、すでに置いてあれば追加の候補から外す
          const addable = catalog.plugins.filter((p) => p.category === c.key && !(p.single && inCat.some((x) => x.key === p.key)))
          return (
            <section key={c.key} className={s.lane} style={{ ['--lane' as string]: `var(--c-${c.key})` }}>
              <div className={s.laneHead}>
                <span className={s.laneNo}>{ci + 1}</span>
                <span className={s.laneName}>{c.label}</span>
                {addable.length > 0 && (
                  <select className={s.add} value="" disabled={running} onChange={(e) => {
                    const uid = e.target.value && pipe.add(e.target.value)
                    if (uid) { setSelected(uid); setTab('params') }
                  }}>
                    <option value="">＋追加</option>
                    {addable.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
                  </select>
                )}
              </div>
              {inCat.map((x) => (
                <StepCard key={x.uid} cfg={x} def={defs.get(x.key)} st={state.get(x.uid)} selected={selected === x.uid}
                  dirty={!!run && runSigs[x.uid] !== undefined && runSigs[x.uid] !== stepSignature(x)} running={running}
                  onSelect={() => {
                    setSelected(x.uid)
                    // 結果があるステップは、設定タブではなく結果タブで開く
                    if (state.get(x.uid)?.report || state.get(x.uid)?.status === 'running') setTab((t) => (t === 'params' ? 'result' : t))
                  }}
                  onToggle={(v) => pipe.setEnabled(x.uid, v)} onMove={(d) => pipe.move(x.uid, d)} onRemove={() => pipe.remove(x.uid)} />
              ))}
              {!inCat.length && <div className={s.laneEmpty}>{c.desc}</div>}
            </section>
          )
        })}
        {/* プラグインのファイルを消した・名前を変えた場合 */}
        {steps.filter((x) => !defs.get(x.key)).map((x) => (
          <div key={x.uid} className={s.missing}>見つからないプラグイン: {x.key}
            <button onClick={() => pipe.remove(x.uid)}>外す</button></div>
        ))}
      </aside>

      <main className={s.detail}>
        {!selCfg || !selDef ? <div className={s.placeholder}>左のステップを選んでください</div> : (
          <StepDetail cfg={selCfg} def={selDef} st={state.get(selCfg.uid)} tab={tab} setTab={setTab} runId={run?.id}
            running={running} catalog={catalog} liveField={liveFields[selCfg.uid]}
            onParam={(n, v) => pipe.setParam(selCfg.uid, n, v)} datasets={datasets} targetCols={targetCols}
            onDemo={(n, p) => makeDemo(selCfg.uid, n, p)} onRunUpTo={() => onRunUpTo(selCfg.uid)} />
        )}
      </main>
    </div>
  )
}
