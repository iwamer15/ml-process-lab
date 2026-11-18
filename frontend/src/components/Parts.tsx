import katex from 'katex'
import { useEffect, useMemo, useState } from 'react'
import { api, errMsg } from '../api'
import type { CompareResult, ParamSpec, PluginDef, ReportItem } from '../types'
import { Item, fmt } from './Charts'
import { FieldPanel } from './FieldPanel'
import s from './Parts.module.css'

// ── 数式 ─────────────────────────────────
export function Formula({ tex, block = true }: { tex: string; block?: boolean }) {
  const html = useMemo(() => {
    try { return katex.renderToString(tex, { displayMode: block, throwOnError: false, strict: false }) } catch { return tex }
  }, [tex, block])
  return <div className={block ? s.formula : s.formulaInline} dangerouslySetInnerHTML={{ __html: html }} />
}

// ── 手法の解説 ────────────────────────────
export function PluginDoc({ p, compact = false }: { p: PluginDef; compact?: boolean }) {
  return (
    <div className={s.doc}>
      <p className={s.docSummary}>{p.summary}</p>
      {p.formula && <Formula tex={p.formula} />}
      {!compact && p.how && <><h4>何をしているか</h4><p className={s.pre}>{p.how}</p></>}
      {p.when && <><h4>いつ使うか</h4><p className={s.pre}>{p.when}</p></>}
      {p.caution && <><h4>注意点</h4><p className={`${s.pre} ${s.caution}`}>{p.caution}</p></>}
    </div>
  )
}

// ── 設定フォーム ──────────────────────────
/**
 * 設定フォーム。列を選ぶ入力は 3 種類:
 *   column     … 読込の目的変数（CSV の列。targetCols）
 *   columns    … 特徴量のうちいくつか（このステップに入ってくる特徴量。columns）
 *   anycolumn(s) … 座標・目的変数・特徴量・使わない列のどれでも（anyColumns。列の役割・行の絞り込み用）
 * ステップに入ってくる列は実行するまで分からないので、未実行のときは入力欄と CSV の列の候補を出す。
 */
export function ParamForm({ specs, values, onChange, disabled, columns, targetCols, datasets, anyColumns = [] }: {
  specs: ParamSpec[]; values: Record<string, unknown>; onChange: (n: string, v: unknown) => void; disabled?: boolean
  columns: string[]; targetCols: string[]; datasets: { path: string; samples: number }[]; anyColumns?: string[]
}) {
  if (!specs.length) return <div className={s.muted}>設定項目はありません</div>
  return (
    <div className={s.params}>
      {specs.map((p) => <Param key={p.name} p={p} v={values[p.name]} set={(v) => onChange(p.name, v)} disabled={disabled}
        columns={columns} targetCols={targetCols} datasets={datasets} anyColumns={anyColumns} />)}
    </div>
  )
}

function Param({ p, v, set, disabled, columns, targetCols, datasets, anyColumns }: {
  p: ParamSpec; v: unknown; set: (v: unknown) => void; disabled?: boolean; columns: string[]; targetCols: string[]
  datasets: { path: string; samples: number }[]; anyColumns: string[]
}) {
  const known = anyColumns.length ? anyColumns : ['x', 'y', 'z', ...targetCols.filter((c) => !['x', 'y', 'z'].includes(c.toLowerCase()))]
  let el
  switch (p.type) {
    case 'bool':
      el = <label className={s.toggle}><input type="checkbox" checked={Boolean(v)} disabled={disabled} onChange={(e) => set(e.target.checked)} />{Boolean(v) ? 'する' : 'しない'}</label>
      break
    case 'select':
      el = <select className={s.input} value={String(v)} disabled={disabled} onChange={(e) => set(e.target.value)}>{p.options?.map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select>
      break
    case 'multiselect':
    case 'columns': {
      const cur = Array.isArray(v) ? (v as string[]) : []
      const opts: [string, string][] = p.type === 'columns' ? columns.map((c) => [c, c]) : p.options ?? []
      el = p.type === 'columns' && !opts.length
        ? <span className={s.muted}>一度実行すると列を選べます（空欄 = 全部）</span>
        : <div className={s.chips}>{opts.map(([a, b]) => (
          <label key={a} className={`${s.optChip} ${cur.includes(a) ? s.optOn : ''}`}>
            <input type="checkbox" checked={cur.includes(a)} disabled={disabled} onChange={(e) => set(e.target.checked ? [...cur, a] : cur.filter((x) => x !== a))} />{b}
          </label>))}</div>
      break
    }
    case 'anycolumn':
      el = (
        <select className={s.input} value={String(v ?? '')} disabled={disabled} onChange={(e) => set(e.target.value)}>
          <option value="">（指定しない）</option>
          {[...new Set([...known, ...(v ? [String(v)] : [])])].map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      )
      break
    case 'anycolumns': {
      const cur = Array.isArray(v) ? (v as string[]) : []
      const opts = [...new Set([...known, ...cur])]
      el = <div className={s.chips}>{opts.map((c) => (
        <label key={c} className={`${s.optChip} ${cur.includes(c) ? s.optOn : ''}`}>
          <input type="checkbox" checked={cur.includes(c)} disabled={disabled} onChange={(e) => set(e.target.checked ? [...cur, c] : cur.filter((x) => x !== c))} />{c}
        </label>))}</div>
      break
    }
    case 'number':
    case 'int':
      el = <input className={s.input} type="number" value={v as number ?? ''} disabled={disabled} step={p.step ?? (p.type === 'int' ? 1 : 'any')} min={p.min} max={p.max}
        onChange={(e) => set(e.target.value === '' ? p.default : p.type === 'int' ? parseInt(e.target.value) : Number(e.target.value))} />
      break
    case 'column':
      el = <select className={s.input} value={String(v ?? '')} disabled={disabled} onChange={(e) => set(e.target.value)}>
        <option value="">（自動: x,y,z 以外の最初の列）</option>
        {targetCols.filter((c) => !['x', 'y', 'z'].includes(c.toLowerCase())).map((c) => <option key={c}>{c}</option>)}
      </select>
      break
    case 'path':
      el = <><input className={s.input} list="mlab-datasets" value={String(v ?? '')} disabled={disabled} onChange={(e) => set(e.target.value)} placeholder="例: demo または C:\\CAE\\data" />
        <datalist id="mlab-datasets">{datasets.map((d) => <option key={d.path} value={d.path}>{d.samples} サンプル</option>)}</datalist></>
      break
    default:
      el = <input className={s.input} value={String(v ?? '')} disabled={disabled} onChange={(e) => set(e.target.value)} />
  }
  return (
    <div className={s.param}>
      <span className={s.paramLabel}>{p.label}</span>
      <div className={s.paramInput}>{el}</div>
      {p.help && <span className={s.paramHelp}>{p.help}</span>}
    </div>
  )
}

// ── ソースコード ──────────────────────────
export function SourceView({ pkey }: { pkey: string }) {
  const [src, setSrc] = useState<{ file: string; source: string } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { api.source(pkey).then(setSrc).catch((e) => setErr(errMsg(e))) }, [pkey])
  if (err) return <div className={s.error}>{err}</div>
  if (!src) return <div className={s.muted}>読み込み中…</div>
  return (
    <div className={s.source}>
      <div className={s.muted}>ファイル: <code>{src.file}</code> — 編集して保存すると、次の操作から自動で読み直します（サーバの再起動は不要）</div>
      <pre>{src.source}</pre>
    </div>
  )
}

// ── 手法の比較 ────────────────────────────
export function ComparePanel({ runId, uid, current, currentReport, candidates, viewsIn }: {
  runId: string; uid: string; current: PluginDef; currentReport: { items: ReportItem[]; summary: [string, unknown][] } | null
  candidates: PluginDef[]; viewsIn: import('../types').Views | null
}) {
  const [picked, setPicked] = useState<string[]>([])
  const [results, setResults] = useState<CompareResult[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [view3d, setView3d] = useState<string | null>(null)
  const groups = useMemo(() => {
    const g = new Set<string>()
    results.forEach((r) => r.report.items.forEach((i) => i.group && g.add(i.group)))
    currentReport?.items.forEach((i) => i.group && g.add(i.group))
    return [...g]
  }, [results, currentReport])
  const [col, setCol] = useState<string | null>(null)
  const curCol = col && groups.includes(col) ? col : groups[0]

  async function run() {
    setErr(null)
    const out: CompareResult[] = []
    for (const k of picked) {
      setBusy(candidates.find((c) => c.key === k)?.name ?? k)
      try { out.push(await api.compare(runId, uid, k, {})) } catch (e) { setErr(`${k}: ${errMsg(e)}`) }
    }
    setResults(out); setBusy(null)
  }
  const cols: { name: string; items: ReportItem[]; summary: [string, unknown][]; ref: string; views: import('../types').Views | null; elapsed?: number }[] = [
    ...(currentReport ? [{ name: `${current.name}（今の設定）`, items: currentReport.items, summary: currentReport.summary, ref: uid, views: null }] : []),
    ...results.map((r) => ({ name: r.name, items: r.report.items, summary: r.report.summary, ref: r.cid, views: r.views_out, elapsed: r.elapsed })),
  ]
  const pickItems = (items: ReportItem[]) => {
    const g = items.filter((i) => i.group === curCol)
    if (g.length) return g
    return items.filter((i) => ['box', 'line', 'bar', 'heatmap', 'hist'].includes(i.type)).slice(0, 3)
  }
  return (
    <div className={s.compare}>
      <p className={s.muted}>このステップの<b>入力と同じデータ</b>に別の手法をかけて、結果を横に並べます（既定の設定で実行）。</p>
      <div className={s.chips}>
        {candidates.filter((c) => c.key !== current.key).map((c) => (
          <label key={c.key} className={`${s.optChip} ${picked.includes(c.key) ? s.optOn : ''}`}>
            <input type="checkbox" checked={picked.includes(c.key)} onChange={(e) => setPicked((x) => e.target.checked ? [...x, c.key] : x.filter((y) => y !== c.key))} />{c.name}
          </label>
        ))}
      </div>
      <div className={s.row}>
        <button className={s.btn} disabled={!picked.length || !!busy} onClick={run}>{busy ? `計算中: ${busy}…` : '比較を実行'}</button>
        {groups.length > 0 && <>
          <span className={s.muted}>列:</span>
          {groups.map((g) => <button key={g} className={`${s.chip} ${g === curCol ? s.chipOn : ''}`} onClick={() => setCol(g)}>{g}</button>)}
        </>}
      </div>
      {err && <div className={s.error}>{err}</div>}
      {cols.length > 1 && (
        <div className={s.cmpGrid} style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(300px, 1fr))` }}>
          {cols.map((c) => (
            <div key={c.ref} className={s.cmpCol}>
              <div className={s.cmpHead}><b>{c.name}</b>{c.elapsed !== undefined && <span className={s.muted}> {c.elapsed.toFixed(2)} 秒</span>}</div>
              <div className={s.cmpSummary}>{c.summary.slice(0, 4).map(([k, v]) => <div key={k}><span>{k}</span><b>{fmt(v)}</b></div>)}</div>
              {pickItems(c.items).map((it, i) => <Item key={i} it={it} />)}
              {c.views && <button className={s.btnSm} onClick={() => setView3d(c.ref)}>この結果を 3D で見る</button>}
            </div>
          ))}
        </div>
      )}
      {view3d && (() => {
        const r = results.find((x) => x.cid === view3d)
        return r ? <div className={s.panel3d}><b>{r.name} の 3D</b><FieldPanel runId={runId} refId={r.cid} viewsIn={viewsIn} viewsOut={r.views_out} prefer={curCol} modifies /></div> : null
      })()}
    </div>
  )
}
