/**
 * パイプライン画面: 上にパイプラインの図（自由なキャンバス。線のつながりが実行の順番）、下に選んだ処理の詳細か枝の比較。
 * 図と詳細の境目はドラッグで高さを変えられる。状態（ステップの構成・実行の状態）は App から受け取る。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, errMsg } from '../api'
import { BranchCompare } from '../components/pipeline/BranchCompare'
import { PipelineCanvas } from '../components/pipeline/PipelineCanvas'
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
  const [view, setView] = useState<'step' | 'branches'>('step')   // 下の欄: 選んだ処理の詳細 / 枝の比較
  // 前回の実行から設定・つながりが変わったステップ
  const dirty = useMemo(() => new Set(run ? steps.filter((x) => runSigs[x.uid] !== undefined && runSigs[x.uid] !== stepSignature(x)).map((x) => x.uid) : []),
    [steps, runSigs, run])
  const [canvasH, setCanvasH] = useCanvasHeight()

  useEffect(() => { api.datasets().then((d) => setDatasets(d.datasets)).catch(() => {}) }, [])
  // 目的変数・列の候補（読込フォルダの最初の CSV の列）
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

  function select(uid: string) {
    setSelected(uid)
    // 結果があるステップは、設定タブではなく結果タブで開く
    if (state.get(uid)?.report || state.get(uid)?.status === 'running') setTab((t) => (t === 'params' ? 'result' : t))
  }

  const onSelect = (uid: string) => { setView('step'); select(uid) }

  return (
    <div className={s.pipeMain}>
      <div className={s.canvasBox} style={{ height: canvasH }}>
        <PipelineCanvas catalog={catalog} defs={defs} steps={steps} state={state} warnings={pipe.warnings} dirty={dirty}
          selected={selected} running={running} onSelect={onSelect}
          onAdd={(key, opt) => { const uid = pipe.add(key, opt); if (uid) setTab('params'); return uid }}
          onConnect={pipe.connect} onDisconnect={pipe.disconnect} onPositions={pipe.setPositions}
          onToggle={pipe.setEnabled} onDuplicate={pipe.duplicateBranch} onArrange={pipe.arrange}
          onRemove={(uids) => { pipe.remove(uids); if (selected && uids.includes(selected)) setSelected(null) }}
          onCompare={() => setView('branches')}
          onUndo={pipe.undo} onRedo={pipe.redo} canUndo={pipe.canUndo} canRedo={pipe.canRedo} />
      </div>
      <Splitter onDrag={setCanvasH} />

      <main className={s.detail}>
        {view === 'branches' ? (
          <>
            <div className={s.branchHead}><h3>枝の比較</h3><button className={s.btnSm} onClick={() => setView('step')}>← 処理の詳細に戻る</button></div>
            <BranchCompare steps={steps} state={state} defs={defs} onSelect={(uid) => { onSelect(uid); setTab('result') }} />
          </>
        ) : !selCfg || !selDef ? (
          <div className={s.placeholder}>
            {selCfg ? `見つからない手法です（${selCfg.key}）。図のノードを選んで Delete で外してください。` : '上の図の処理（ノード）を選ぶと、ここに設定と結果が出ます。右の点から線を引いてつなぎ、空いた所へ引いて離すと処理を追加できます。'}
          </div>
        ) : (
          <StepDetail cfg={selCfg} def={selDef} st={state.get(selCfg.uid)} tab={tab} setTab={setTab} runId={run?.id}
            running={running} catalog={catalog} liveField={liveFields[selCfg.uid]}
            onParam={(n, v) => pipe.setParam(selCfg.uid, n, v)} datasets={datasets} targetCols={targetCols}
            onDemo={(n, p) => makeDemo(selCfg.uid, n, p)} onRunUpTo={() => onRunUpTo(selCfg.uid)}
            warnings={pipe.warnings[selCfg.uid] ?? []} onChangeMethod={(key) => pipe.changeMethod(selCfg.uid, key)} />
        )}
      </main>
    </div>
  )
}

/** 図の高さ（ブラウザに覚えておく） */
function useCanvasHeight(): [number, (h: number) => void] {
  const KEY = 'mlab.canvasH'
  const [h, setH] = useState(() => {
    try { const v = Number(localStorage.getItem(KEY)); if (v > 0) return v } catch { /* 保存できない環境 */ }
    return Math.round(window.innerHeight * 0.48)
  })
  const set = (v: number) => {
    const c = Math.max(180, Math.min(window.innerHeight - 160, v))
    setH(c)
    try { localStorage.setItem(KEY, String(c)) } catch { /* 保存できない環境 */ }
  }
  return [h, set]
}

/** 図と詳細の境目（ドラッグで図の高さを変える） */
function Splitter({ onDrag }: { onDrag: (h: number) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div ref={ref} className={s.splitter} title="ドラッグで図の高さを変える"
      onPointerDown={(e) => {
        const top = ref.current?.previousElementSibling?.getBoundingClientRect().top ?? 0
        const move = (ev: PointerEvent) => onDrag(ev.clientY - top)
        const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
        e.preventDefault()
      }} />
  )
}
