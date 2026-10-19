/**
 * ステップの入出力を 3D で見るパネル。
 * 「処理前と並べる」で、同じ列の処理前（左）・処理後（右）をカメラ連動で比較できる。
 */
import { useEffect, useMemo, useState } from 'react'
import { api, errMsg } from '../api'
import type { LiveField } from '../useRun'
import type { Views } from '../types'
import { CameraSync, Cloud3D, DIV_CSS, TURBO_CSS, cloudStats, type ColorMode } from './Cloud3D'
import { fmt } from './Charts'
import s from './FieldPanel.module.css'

interface Opt { id: string; label: string; ref: string; col: string; mode: ColorMode; live?: boolean }

function optionsOf(ref: string, v: Views | null, live?: LiveField): Opt[] {
  const out: Opt[] = []
  if (live) out.push({ id: 'live', label: `🔴 ${live.name}（リアルタイム）`, ref: live.fid, col: '', mode: 'seq', live: true })
  if (!v) return out
  for (const m of v.preds) {
    out.push({ id: `pred:${m}`, label: `予測: ${m}`, ref, col: `__pred__:${m}`, mode: 'seq' })
    out.push({ id: `err:${m}`, label: `誤差（予測 − 実測）: ${m}`, ref, col: `__err__:${m}`, mode: 'div' })
  }
  if (v.target) {
    out.push({ id: 'target', label: `目的変数 ${v.target_name}`, ref, col: '__target__', mode: 'seq' })
    out.push({ id: 'target_raw', label: `目的変数 ${v.target_name}（元の単位）`, ref, col: '__target_raw__', mode: 'seq' })
  }
  if (v.split) out.push({ id: 'split', label: '区分（青=学習・橙=検証・緑=テスト）', ref, col: '__split__', mode: 'cat' })
  for (const c of v.cols) out.push({ id: `col:${c}`, label: `特徴量: ${c}`, ref, col: c, mode: 'seq' })
  for (const c of v.extra) out.push({ id: `extra:${c}`, label: `CSV の列: ${c}`, ref, col: c, mode: 'seq' })
  return out
}

interface Props {
  runId: string
  refId: string
  viewsIn: Views | null
  viewsOut: Views | null
  live?: LiveField
  prefer?: string        // 最初に選ぶ列
  modifies: boolean
}

export function FieldPanel({ runId, refId, viewsIn, viewsOut, live, prefer, modifies }: Props) {
  const opts = useMemo(() => optionsOf(refId, viewsOut, live), [refId, viewsOut, live?.fid, live?.name])
  const samples = viewsOut?.samples ?? []
  const pick = () => opts.find((o) => o.id === `col:${prefer}`)?.id ?? opts.find((o) => o.live)?.id
    ?? opts.find((o) => o.id.startsWith('err:'))?.id ?? opts.find((o) => o.id === 'target')?.id ?? opts[0]?.id
  const [optId, setOptId] = useState<string | undefined>(pick)
  const opt = opts.find((o) => o.id === optId) ?? opts[0]
  const [sample, setSample] = useState(samples[0] ?? '')
  const inHas = !!viewsIn && !!opt && !opt.live && (opt.col === '__target__' || opt.col === '__target_raw__' || viewsIn.cols.includes(opt.col) || viewsIn.extra.includes(opt.col))
  const [pair, setPair] = useState(modifies)
  const showPair = pair && inHas
  const [clipZ, setClipZ] = useState(1)
  const [low, setLow] = useState(0)
  const [divK, setDivK] = useState(1)
  const [left, setLeft] = useState<Float32Array | null>(null)
  const [right, setRight] = useState<Float32Array | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const sync = useMemo(() => new CameraSync(), [refId])

  useEffect(() => { setOptId(pick()) }, [refId, opts.length])
  useEffect(() => { if (!samples.includes(sample)) setSample(samples[0] ?? '') }, [samples.join(',')])

  // 右（処理後 / 単独）
  useEffect(() => {
    if (!opt) return
    let alive = true
    setErr(null)
    api.field(runId, opt.ref, 'out', opt.live ? '' : sample, opt.col)
      .then((r) => alive && setRight(r)).catch((e) => alive && (setErr(errMsg(e)), setRight(null)))
    return () => { alive = false }
  }, [runId, opt?.ref, opt?.col, sample, opt?.live ? live?.version : 0])

  // 左（処理前）
  useEffect(() => {
    if (!showPair || !opt) { setLeft(null); return }
    let alive = true
    api.field(runId, opt.ref, 'in', sample, opt.col).then((r) => alive && setLeft(r)).catch(() => alive && setLeft(null))
    return () => { alive = false }
  }, [runId, opt?.ref, opt?.col, sample, showPair])

  if (!opts.length) return <div className={s.empty}>このステップには 3D で見られるデータがありません</div>
  const views = showPair ? [['処理前', left], ['処理後', right]] as const : [['', right]] as const
  return (
    <div className={s.wrap}>
      <div className={s.bar}>
        {!opt?.live && <label>サンプル<select value={sample} onChange={(e) => setSample(e.target.value)}>{samples.map((x) => <option key={x}>{x}</option>)}</select></label>}
        <label>表示<select value={opt?.id} onChange={(e) => setOptId(e.target.value)}>{opts.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
        {inHas && <label className={s.check}><input type="checkbox" checked={pair} onChange={(e) => setPair(e.target.checked)} />処理前と並べる</label>}
        <label className={s.slider}>Z 断面<input type="range" min={0.02} max={1} step={0.01} value={clipZ} onChange={(e) => setClipZ(Number(e.target.value))} /></label>
        {opt?.mode === 'seq' && <label className={s.slider}>色の下限<input type="range" min={0} max={0.95} step={0.05} value={low} onChange={(e) => setLow(Number(e.target.value))} /></label>}
        {opt?.mode === 'div' && <label className={s.slider}>色の範囲<input type="range" min={0.1} max={3} step={0.1} value={divK} onChange={(e) => setDivK(Number(e.target.value))} /></label>}
      </div>
      {err && <div className={s.error}>{err}</div>}
      <div className={showPair ? s.two : s.one}>
        {views.map(([name, raw]) => <View key={name || 'one'} name={name} raw={raw} mode={opt?.mode ?? 'seq'} low={low} divK={divK} clipZ={clipZ} sync={sync} />)}
      </div>
      <div className={s.hint}>ドラッグで回転・右ドラッグで移動・ホイールで拡大。{showPair ? '左右のカメラは連動します。' : ''}{opt?.live ? '学習中は自動で更新されます。' : ''}</div>
    </div>
  )
}

function View({ name, raw, mode, low, divK, clipZ, sync }: {
  name: string; raw: Float32Array | null; mode: ColorMode; low: number; divK: number; clipZ: number; sync: CameraSync
}) {
  const st = useMemo(() => (raw && raw.length ? cloudStats(raw) : null), [raw])
  const range: [number, number] = !st ? [0, 1] : mode === 'div' ? [-st.a99 * divK, st.a99 * divK] : [st.vmin + (st.vmax - st.vmin) * low, st.vmax]
  return (
    <div className={s.viewBox}>
      {name && <div className={s.viewName}>{name}</div>}
      <div className={s.view}><Cloud3D raw={raw} mode={mode} range={range} clipZ={clipZ} sync={sync} /></div>
      {st && mode !== 'cat' && (
        <div className={s.legend}>
          <span>{fmt(range[0])}</span><i style={{ background: mode === 'div' ? DIV_CSS : TURBO_CSS }} /><span>{fmt(range[1])}</span>
          <span className={s.meta}>{st.n.toLocaleString()} 点・値 {fmt(st.vmin)} 〜 {fmt(st.vmax)}</span>
        </div>
      )}
    </div>
  )
}
