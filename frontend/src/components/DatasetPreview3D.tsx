/**
 * 読み込み前のデータの 3D 確認（「データ読込」の 3D タブ。実行しなくても見られる）。
 *
 * - サンプルの結果 CSV の値（目的変数など）を点群の色で表示
 * - 対応付けた STL を半透明の面で重ねる → CSV と STL の位置・向き・単位がそろっているかを目で確認できる
 * 点が多い場合は、サーバ側で最大 40 万点に間引いて送る（server.py の PREVIEW_MAX_POINTS）。
 */
import { useEffect, useMemo, useState } from 'react'
import { api, errMsg } from '../api'
import { fmt } from './Charts'
import { Cloud3D, TURBO_CSS, cloudStats } from './Cloud3D'
import ui from '../ui.module.css'
import s from './FieldPanel.module.css'

interface Info { columns: string[]; points: number; shown: number; has_stl: boolean }

interface Props {
  root: string
  sample: string | null                 // 表で「3D」を押したサンプル（無ければ先頭）
  onSample: (name: string) => void
}

export function DatasetPreview3D({ root, sample, onSample }: Props) {
  const [names, setNames] = useState<string[]>([])
  const [stlNames, setStlNames] = useState<Record<string, string | null>>({})
  const [info, setInfo] = useState<Info | null>(null)
  const [col, setCol] = useState('')
  const [raw, setRaw] = useState<Float32Array | null>(null)
  const [mesh, setMesh] = useState<Float32Array | null>(null)
  const [showStl, setShowStl] = useState(true)
  const [opacity, setOpacity] = useState(0.15)
  const [clipZ, setClipZ] = useState(1)
  const [low, setLow] = useState(0)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const current = sample && names.includes(sample) ? sample : names[0] ?? ''

  // サンプルの一覧（データセットの組み立てと同じ対応付け）
  useEffect(() => {
    if (!root) return
    api.datasetPreview(root)
      .then((p) => { setNames(p.samples.map((x) => x.name)); setStlNames(Object.fromEntries(p.samples.map((x) => [x.name, x.stl]))); setErr(null) })
      .catch((e) => { setNames([]); setErr(errMsg(e)) })
  }, [root])

  // サンプルを選んだら: 列の一覧と STL を読む
  useEffect(() => {
    if (!current) return
    let alive = true
    setInfo(null); setMesh(null); setCol(''); setErr(null)
    api.datasetSampleInfo(root, current).then((i) => {
      if (!alive) return
      setInfo(i); setCol(i.columns[0] ?? '')
      if (i.has_stl) api.datasetStl(root, current).then((m) => alive && setMesh(m)).catch((e) => alive && setErr(errMsg(e)))
    }).catch((e) => alive && setErr(errMsg(e)))
    return () => { alive = false }
  }, [root, current])

  // 表示する列を読む
  useEffect(() => {
    if (!current || !info) return
    let alive = true
    setBusy(true)
    api.datasetField(root, current, col)
      .then((r) => alive && setRaw(r)).catch((e) => alive && setErr(errMsg(e))).finally(() => alive && setBusy(false))
    return () => { alive = false }
  }, [root, current, col, info])

  const st = useMemo(() => (raw && raw.length ? cloudStats(raw) : null), [raw])
  const range: [number, number] = st ? [st.vmin + (st.vmax - st.vmin) * low, st.vmax] : [0, 1]

  if (!root) return <div className={ui.muted}>「設定」タブでデータのフォルダを指定してください</div>
  if (!names.length) return <div className={ui.muted}>{err ?? '結果 CSV が見つかりません'}</div>

  return (
    <div className={s.wrap}>
      <div className={s.bar}>
        <label>サンプル
          <select className={ui.input} value={current} onChange={(e) => onSample(e.target.value)}>
            {names.map((n) => <option key={n}>{n}</option>)}
          </select>
        </label>
        <label>表示する列
          <select className={ui.input} value={col} onChange={(e) => setCol(e.target.value)} disabled={!info}>
            {info?.columns.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label title={stlNames[current] ?? 'STL が対応付けられていません'}>
          <input type="checkbox" checked={showStl} disabled={!mesh} onChange={(e) => setShowStl(e.target.checked)} />
          STL を重ねる{!info?.has_stl && info ? '（未設定）' : ''}
        </label>
        {mesh && showStl && (
          <label className={s.slider}>STL の濃さ<input type="range" min={0.05} max={0.9} step={0.05} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} /></label>
        )}
        <label className={s.slider}>Z 断面<input type="range" min={0.02} max={1} step={0.01} value={clipZ} onChange={(e) => setClipZ(Number(e.target.value))} /></label>
        <label className={s.slider}>色の下限<input type="range" min={0} max={0.95} step={0.05} value={low} onChange={(e) => setLow(Number(e.target.value))} /></label>
        {busy && <span className={ui.muted} role="status">読み込んでいます…</span>}
      </div>
      {err && <div className={`${ui.note} ${ui.err}`} role="alert">× 表示できませんでした: {err}</div>}
      <div className={s.one}>
        <div className={s.viewBox}>
          <div className={s.view}>
            <Cloud3D raw={raw} mode="seq" range={range} clipZ={clipZ} mesh={showStl ? mesh : null} meshOpacity={opacity} />
          </div>
          {st && info && (
            <div className={s.legend}>
              <span>{fmt(range[0])}</span><i style={{ background: TURBO_CSS }} /><span>{fmt(range[1])}</span>
              <span>
                {col}・{info.shown < info.points ? `${info.shown.toLocaleString()} / ${info.points.toLocaleString()} 点を表示（間引き）` : `${info.points.toLocaleString()} 点`}
                {stlNames[current] ? `・STL: ${stlNames[current]}` : '・STL なし'}
              </span>
            </div>
          )}
        </div>
      </div>
      <div className={ui.muted}>
        面（STL）と点（CSV）がずれている場合は、前処理の「STL の位置合わせ確認」を足すか、「設定」で STL を選び直してください。
      </div>
    </div>
  )
}
