/**
 * パイプライン画面: 主が図（処理のノードを線でつなぐ。線のつながりが実行の順番）、
 * 補助が、選んだ処理の区画（設定・結果・データ・3D・比較・解説・コード）。
 *
 * 補助の区画は、左の縁をドラッグ（または ← →）で幅を変えられ、「広げる」で画面いっぱいにできる（3D やグラフを大きく見るとき）。
 * 閉じる: 「閉じる」／ Esc ／ 図の空いた所を押す。幅 840px 未満では、図と 1 つずつ見せる。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { BranchCompare } from '../components/pipeline/BranchCompare'
import { PipelineCanvas } from '../components/pipeline/PipelineCanvas'
import { StepDetail } from '../components/pipeline/StepDetail'
import { NARROW, defaultDrawerWidth, type DetailTab, type Notify } from '../constants'
import type { RunSnapshot } from '../types'
import type { LiveField } from '../useRun'
import { stepSignature, type usePipeline } from '../usePipeline'
import s from '../App.module.css'
import ui from '../ui.module.css'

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
  notify: Notify
  starting: boolean
}

export function PipelinePage({ pipe, run, liveFields, runSigs, selected, setSelected, tab, setTab, onRunUpTo, notify, starting }: Props) {
  const { catalog, defs, steps } = pipe
  const [datasets, setDatasets] = useState<{ path: string; samples: number }[]>([])
  const [targetCols, setTargetCols] = useState<string[]>([])
  const [dataVersion, setDataVersion] = useState(0)   // デモデータを作り直したら上げる（同じフォルダ名でも読み直すため）
  const state = useMemo(() => new Map((run?.steps ?? []).map((x) => [x.uid, x])), [run])
  const running = run?.status === 'running' || starting
  // 補助の区画: 何を出すか（選んだ処理 / 枝の比較）と、開いているか
  const [view, setView] = useState<'step' | 'branches'>('step')
  const [open, setOpen] = useState(() => window.innerWidth >= NARROW)
  const [wide, setWide] = useState(false)
  const [width, setWidth] = useDrawerWidth()
  // 前回の実行から設定・つながりが変わったステップ
  const dirty = useMemo(() => new Set(run ? steps.filter((x) => runSigs[x.uid] !== undefined && runSigs[x.uid] !== stepSignature(x)).map((x) => x.uid) : []),
    [steps, runSigs, run])

  useEffect(() => { api.datasets().then((d) => setDatasets(d.datasets)).catch(() => {}) }, [])
  // 目的変数・列の候補（読込フォルダの最初の CSV の列）
  useEffect(() => {
    if (!pipe.root) { setTargetCols([]); return }
    const t = setTimeout(() => api.scan(pipe.root).then((r) => setTargetCols(r.columns)).catch(() => setTargetCols([])), 500)
    return () => clearTimeout(t)
  }, [pipe.root, dataVersion])
  // 外から選ばれたとき（実行後に失敗や書き出しを開くなど）も区画を開く。最初の自動の選択では、狭い画面で図を隠さない
  const shown = useRef(false)
  useEffect(() => {
    if (!selected) return
    if (shown.current || window.innerWidth >= NARROW) setOpen(true)
    shown.current = true; setView('step')
  }, [selected])

  function close() {
    setOpen(false); setWide(false)
    // 閉じたら、開く元になったノードにフォーカスを戻す
    document.querySelector<HTMLElement>(`.react-flow__node[data-id="${selected}"]`)?.focus({ preventScroll: true })
  }
  // Esc で閉じる（入力欄・ダイアログの中は除く）
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.key === 'Escape' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) && !document.querySelector('dialog[open]')) close()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  if (!catalog) return null
  const selCfg = steps.find((x) => x.uid === selected) ?? null
  const selDef = selCfg ? defs.get(selCfg.key) : undefined
  const nameOf = (uid: string) => defs.get(steps.find((x) => x.uid === uid)?.key ?? '')?.name ?? 'この処理'

  async function makeDemo(uid: string, samples: number, points: number) {
    const r = await api.demo(samples, points)
    pipe.setParam(uid, 'root', r.root)
    setDatasets((await api.datasets()).datasets); setDataVersion((n) => n + 1)
    notify(`デモデータを ${samples} 件作りました`)
  }

  function onSelect(uid: string) {
    setSelected(uid); setView('step'); setOpen(true)
    // 結果があるステップは、設定タブではなく結果タブで開く
    if (state.get(uid)?.report || state.get(uid)?.status === 'running') setTab((t) => (t === 'params' ? 'result' : t))
  }
  function onRemove(uids: string[]) {
    const label = uids.length === 1 ? `「${nameOf(uids[0])}」` : `${uids.length} 個の処理`
    pipe.remove(uids)
    if (selected && uids.includes(selected)) setSelected(null)
    notify(`${label}を外しました`, true)
  }
  function onDuplicate(uid: string) {
    const n = pipe.duplicateBranch(uid)
    if (n) notify(`「${nameOf(uid)}」から後ろを、別の枝として複製しました`, true)
    return n
  }

  const showDrawer = open && (view === 'branches' || !!selCfg)
  const tools = (
    <div className={s.headTools}>
      <button className={`${ui.btn} ${ui.sm} ${ui.quiet} ${s.widen}`} aria-pressed={wide} title={wide ? '元の幅に戻す' : '3D やグラフを大きく見る'} onClick={() => setWide((w) => !w)}>{wide ? '幅を戻す' : '広げる'}</button>
      <button className={`${ui.btn} ${ui.sm} ${ui.quiet}`} title="閉じる（Esc）" onClick={close}>閉じる</button>
    </div>
  )
  const back = <button className={`${ui.btn} ${ui.sm} ${s.back}`} onClick={close}>← 図に戻る</button>

  return (
    <main className={s.pipeMain}>
      <div className={s.canvasBox}>
        <PipelineCanvas catalog={catalog} defs={defs} steps={steps} state={state} warnings={pipe.warnings} dirty={dirty}
          selected={selected} running={running} onSelect={onSelect} onPaneClick={() => setOpen(false)}
          onAdd={(key, opt) => { const uid = pipe.add(key, opt); if (uid) setTab('params'); return uid }}
          onConnect={pipe.connect} onPositions={pipe.setPositions}
          onDisconnect={(t) => { pipe.disconnect(t); notify(`「${nameOf(t)}」への線を外しました`, true) }}
          onDuplicate={onDuplicate} onArrange={pipe.arrange} onRemove={onRemove}
          onCompare={() => { setView('branches'); setOpen(true) }}
          onUndo={pipe.undo} onRedo={pipe.redo} canUndo={pipe.canUndo} canRedo={pipe.canRedo} />
      </div>

      {showDrawer && (
        <aside className={`${s.drawer} ${wide ? s.drawerWide : ''}`} style={wide ? undefined : { width }} aria-label={view === 'branches' ? '枝の比較' : '選んだ処理'}>
          {!wide && <DrawerEdge width={width} onChange={setWidth} />}
          {view === 'branches' ? <>
            <div className={s.drawerHead} style={{ paddingBottom: 'var(--sp-3)' }}>
              <div className={s.headRow}>{back}<h2 className={s.name}>枝の比較</h2>{tools}</div>
            </div>
            <div className={s.drawerBody}><BranchCompare steps={steps} state={state} defs={defs} onSelect={(uid) => { onSelect(uid); setTab('result') }} /></div>
          </> : selCfg && !selDef ? <>
            <div className={s.drawerHead} style={{ paddingBottom: 'var(--sp-3)' }}>
              <div className={s.headRow}>{back}<h2 className={s.name}>見つからない手法</h2>{tools}</div>
            </div>
            <div className={s.drawerBody}>
              <div className={`${ui.note} ${ui.err}`}>× 「{selCfg.key}」のファイルがないか、読み込みに失敗しています。手法ライブラリで確かめるか、この処理を外してください。</div>
              <div><button className={`${ui.btn} ${ui.danger}`} disabled={running} onClick={() => onRemove([selCfg.uid])}>この処理を外す</button></div>
            </div>
          </> : selCfg && selDef && (
            <StepDetail key={selCfg.uid} cfg={selCfg} def={selDef} st={state.get(selCfg.uid)} tab={tab} setTab={setTab} runId={run?.id}
              running={running} catalog={catalog} liveField={liveFields[selCfg.uid]} tools={tools} back={back} steps={steps} defs={defs}
              dirty={dirty.has(selCfg.uid)} dataVersion={dataVersion}
              onParam={(n, v) => pipe.setParam(selCfg.uid, n, v)} datasets={datasets} targetCols={targetCols}
              onDemo={(n, p) => makeDemo(selCfg.uid, n, p)} onRunUpTo={() => onRunUpTo(selCfg.uid)}
              warnings={pipe.warnings[selCfg.uid] ?? []}
              onChangeMethod={(key) => { pipe.changeMethod(selCfg.uid, key); notify(`「${defs.get(key)?.name}」に切り替えました（設定は既定値です）`, true) }}
              onToggle={(v) => pipe.setEnabled(selCfg.uid, v)} onRemove={() => onRemove([selCfg.uid])}
              onDuplicate={() => { const n = onDuplicate(selCfg.uid); if (n) onSelect(n) }}
              onParent={(p) => { if (p) pipe.connect(p, selCfg.uid); else pipe.disconnect(selCfg.uid) }} />
          )}
        </aside>
      )}
    </main>
  )
}

/** 補助の区画の幅（ブラウザに覚えておく） */
function useDrawerWidth(): [number, (w: number) => void] {
  const KEY = 'mlab.drawerW2'
  const [w, setW] = useState(() => {
    try { const v = Number(localStorage.getItem(KEY)); if (v > 0) return v } catch { /* 保存できない環境 */ }
    return defaultDrawerWidth()
  })
  const set = (v: number) => {
    const c = Math.max(360, Math.min(window.innerWidth - 360, v))
    setW(c)
    try { localStorage.setItem(KEY, String(c)) } catch { /* 保存できない環境 */ }
  }
  return [w, set]
}

/** 補助の区画の左の縁（ドラッグか ← → で幅を変える） */
function DrawerEdge({ width, onChange }: { width: number; onChange: (w: number) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div ref={ref} className={s.drawerEdge} title="ドラッグで幅を変える" role="separator" aria-orientation="vertical" aria-label="区画の幅"
      aria-valuenow={width} tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'ArrowLeft') onChange(width + 24); if (e.key === 'ArrowRight') onChange(width - 24) }}
      onPointerDown={(e) => {
        const right = ref.current?.parentElement?.getBoundingClientRect().right ?? window.innerWidth
        const move = (ev: PointerEvent) => onChange(right - ev.clientX)
        const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
        e.preventDefault()
      }} />
  )
}
