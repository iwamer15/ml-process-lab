/**
 * パイプライン画面: 画面いっぱいのキャンバス（処理のノードを線でつなぐ。線のつながりが実行の順番）と、
 * ノードを押すと右から開くドロワー（設定・結果・データ・3D・比較・解説・コード）。
 *
 * ドロワーは左の縁をドラッグで幅を変えられ、「⤢」で広げる（3D やグラフを大きく見るとき）。
 * 閉じる: × ／ Esc ／ キャンバスの空いた所を押す。状態（ステップの構成・実行の状態）は App から受け取る。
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
  // ドロワー: 何を出すか（選んだ処理 / 枝の比較）と、開いているか
  const [view, setView] = useState<'step' | 'branches'>('step')
  const [open, setOpen] = useState(true)
  const [wide, setWide] = useState(false)
  const [width, setWidth] = useDrawerWidth()
  // 前回の実行から設定・つながりが変わったステップ
  const dirty = useMemo(() => new Set(run ? steps.filter((x) => runSigs[x.uid] !== undefined && runSigs[x.uid] !== stepSignature(x)).map((x) => x.uid) : []),
    [steps, runSigs, run])

  useEffect(() => { api.datasets().then((d) => setDatasets(d.datasets)).catch(() => {}) }, [])
  // 目的変数・列の候補（読込フォルダの最初の CSV の列）
  useEffect(() => {
    if (pipe.root) api.scan(pipe.root).then((r) => setTargetCols(r.columns)).catch(() => setTargetCols([]))
  }, [pipe.root])
  // 外から選ばれたとき（実行後にエラーや書き出しを開くなど）もドロワーを開く
  useEffect(() => { if (selected) { setOpen(true); setView('step') } }, [selected])
  // Esc で閉じる（入力欄・メニューの中は除く）
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.key === 'Escape' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) setOpen(false)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])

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

  function onSelect(uid: string) {
    setSelected(uid); setView('step'); setOpen(true)
    // 結果があるステップは、設定タブではなく結果タブで開く
    if (state.get(uid)?.report || state.get(uid)?.status === 'running') setTab((t) => (t === 'params' ? 'result' : t))
  }

  const showDrawer = open && (view === 'branches' || !!selCfg)

  return (
    <div className={s.pipeMain}>
      <div className={s.canvasBox}>
        <PipelineCanvas catalog={catalog} defs={defs} steps={steps} state={state} warnings={pipe.warnings} dirty={dirty}
          selected={selected} running={running} onSelect={onSelect} onPaneClick={() => setOpen(false)}
          onAdd={(key, opt) => { const uid = pipe.add(key, opt); if (uid) setTab('params'); return uid }}
          onConnect={pipe.connect} onDisconnect={pipe.disconnect} onPositions={pipe.setPositions}
          onToggle={pipe.setEnabled} onDuplicate={pipe.duplicateBranch} onArrange={pipe.arrange}
          onRemove={(uids) => { pipe.remove(uids); if (selected && uids.includes(selected)) setSelected(null) }}
          onCompare={() => { setView('branches'); setOpen(true) }}
          onUndo={pipe.undo} onRedo={pipe.redo} canUndo={pipe.canUndo} canRedo={pipe.canRedo} />
      </div>

      {showDrawer && (
        <aside className={`${s.drawer} ${wide ? s.drawerWide : ''}`} style={wide ? undefined : { width }}>
          {!wide && <DrawerEdge onDrag={setWidth} />}
          <div className={s.drawerHead}>
            <span className={s.drawerTitle}>{view === 'branches' ? '枝の比較' : ''}</span>
            <button className={s.drawerBtn} title={wide ? '元の幅に戻す' : '広げる（3D やグラフを大きく見る）'} onClick={() => setWide((w) => !w)}>{wide ? '⤡ 戻す' : '⤢ 広げる'}</button>
            <button className={s.drawerBtn} title="閉じる（Esc）" onClick={() => setOpen(false)}>× 閉じる</button>
          </div>
          <div className={s.drawerBody}>
            {view === 'branches' ? (
              <BranchCompare steps={steps} state={state} defs={defs} onSelect={(uid) => { onSelect(uid); setTab('result') }} />
            ) : selCfg && !selDef ? (
              <div className={s.placeholder}>見つからない手法です（{selCfg.key}）。図のノードを選んで Delete で外してください。</div>
            ) : selCfg && selDef && (
              <StepDetail cfg={selCfg} def={selDef} st={state.get(selCfg.uid)} tab={tab} setTab={setTab} runId={run?.id}
                running={running} catalog={catalog} liveField={liveFields[selCfg.uid]}
                onParam={(n, v) => pipe.setParam(selCfg.uid, n, v)} datasets={datasets} targetCols={targetCols}
                onDemo={(n, p) => makeDemo(selCfg.uid, n, p)} onRunUpTo={() => onRunUpTo(selCfg.uid)}
                warnings={pipe.warnings[selCfg.uid] ?? []} onChangeMethod={(key) => pipe.changeMethod(selCfg.uid, key)} />
            )}
          </div>
        </aside>
      )}
    </div>
  )
}

/** ドロワーの幅（ブラウザに覚えておく） */
function useDrawerWidth(): [number, (w: number) => void] {
  const KEY = 'mlab.drawerW'
  const [w, setW] = useState(() => {
    try { const v = Number(localStorage.getItem(KEY)); if (v > 0) return v } catch { /* 保存できない環境 */ }
    return Math.round(Math.min(760, window.innerWidth * 0.5))
  })
  const set = (v: number) => {
    const c = Math.max(380, Math.min(window.innerWidth - 240, v))
    setW(c)
    try { localStorage.setItem(KEY, String(c)) } catch { /* 保存できない環境 */ }
  }
  return [w, set]
}

/** ドロワーの左の縁（ドラッグで幅を変える） */
function DrawerEdge({ onDrag }: { onDrag: (w: number) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div ref={ref} className={s.drawerEdge} title="ドラッグで幅を変える"
      onPointerDown={(e) => {
        const right = ref.current?.parentElement?.getBoundingClientRect().right ?? window.innerWidth
        const move = (ev: PointerEvent) => onDrag(right - ev.clientX)
        const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
        e.preventDefault()
      }} />
  )
}
