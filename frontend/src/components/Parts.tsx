import katex from 'katex'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, errMsg } from '../api'
import type { CompareResult, ParamSpec, PluginDef, ReportItem } from '../types'
import { Item, fmt } from './Charts'
import { FieldPanel } from './FieldPanel'
import ui from '../ui.module.css'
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
      <p>{p.summary}</p>
      {p.when && <section><h4>いつ使うか</h4><p className={s.pre}>{p.when}</p></section>}
      {!compact && <>
        {p.how && <section><h4>何をしているか</h4><p className={s.pre}>{p.how}</p></section>}
        {p.formula && <section><h4>数式</h4><Formula tex={p.formula} /></section>}
        {p.caution && <section><h4>注意点</h4><p className={s.pre}>{p.caution}</p></section>}
      </>}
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
  if (!specs.length) return <p className={ui.muted}>この処理に設定はありません</p>
  const common = specs.filter((p) => !p.advanced), more = specs.filter((p) => p.advanced)
  const changed = more.filter((p) => values[p.name] !== undefined && JSON.stringify(values[p.name]) !== JSON.stringify(p.default)).length
  const fields = (ps: ParamSpec[]) => (
    <div className={s.params}>
      {ps.map((p) => <Param key={p.name} p={p} v={values[p.name]} set={(v) => onChange(p.name, v)} disabled={disabled}
        columns={columns} targetCols={targetCols} datasets={datasets} anyColumns={anyColumns} />)}
    </div>
  )
  return (
    <>
      {common.length > 0 && fields(common)}
      {more.length > 0 && (
        <details className={ui.fold}>
          <summary>詳しい設定<small>{changed ? `${changed} 件を変更中` : '既定値のまま'}</small></summary>
          <div className={ui.foldBody}>{fields(more)}</div>
        </details>
      )}
    </>
  )
}

/** 数値の入力。打っている途中は空欄や範囲外でもそのまま見せ、正しい値になったときだけ反映する */
function NumberInput({ p, v, set, disabled }: { p: ParamSpec; v: unknown; set: (v: unknown) => void; disabled?: boolean }) {
  const [text, setText] = useState(String(v ?? ''))
  useEffect(() => { if (Number(text) !== v || text === '') setText(String(v ?? '')) }, [v])
  const check = (t: string): string | null => {
    const n = Number(t)
    if (t.trim() === '' || !Number.isFinite(n)) return `数値を入れてください（空のままなら ${p.default} に戻します）`
    if (p.type === 'int' && !Number.isInteger(n)) return '整数で入れてください'
    if (p.min !== undefined && n < p.min) return `${p.min} 以上にしてください`
    if (p.max !== undefined && n > p.max) return `${p.max} 以下にしてください`
    return null
  }
  const bad = check(text)
  return (
    <>
      <input className={ui.input} type="number" value={text} disabled={disabled} step={p.step ?? (p.type === 'int' ? 1 : 'any')} min={p.min} max={p.max} aria-invalid={!!bad}
        onChange={(e) => { setText(e.target.value); if (!check(e.target.value)) set(Number(e.target.value)) }}
        onBlur={() => { if (text.trim() === '') { setText(String(p.default)); set(p.default) } else if (bad) setText(String(v ?? p.default)) }} />
      {bad && <span className={`${ui.note} ${ui.err}`}>× {bad}</span>}
    </>
  )
}

function Chips({ opts, cur, set, disabled }: { opts: [string, string][]; cur: string[]; set: (v: string[]) => void; disabled?: boolean }) {
  return <div className={ui.chips}>{opts.map(([a, b]) => {
    const on = cur.includes(a)
    return (
      <label key={a} className={`${ui.chip} ${on ? ui.chipOn : ''}`}>
        <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => set(e.target.checked ? [...cur, a] : cur.filter((x) => x !== a))} />{on && '✓ '}{b}
      </label>)
  })}</div>
}

function Param({ p, v, set, disabled, columns, targetCols, datasets, anyColumns }: {
  p: ParamSpec; v: unknown; set: (v: unknown) => void; disabled?: boolean; columns: string[]; targetCols: string[]
  datasets: { path: string; samples: number }[]; anyColumns: string[]
}) {
  const known = anyColumns.length ? anyColumns : ['x', 'y', 'z', ...targetCols.filter((c) => !['x', 'y', 'z'].includes(c.toLowerCase()))]
  const list = Array.isArray(v) ? (v as string[]) : []
  const help = p.help && <span className={ui.muted}>{p.help}</span>
  const one = (el: ReactNode) => <label className={ui.field}><span className={ui.label}>{p.label}</span>{el}{help}</label>
  const many = (el: ReactNode) => <fieldset className={s.group}><legend>{p.label}</legend><div className={ui.stackS}>{el}{help}</div></fieldset>
  const select = (children: ReactNode) => one(<select className={ui.input} value={String(v ?? '')} disabled={disabled} onChange={(e) => set(e.target.value)}>{children}</select>)
  switch (p.type) {
    case 'bool':
      return <div className={ui.field}><label className={ui.inline}><input type="checkbox" checked={Boolean(v)} disabled={disabled} onChange={(e) => set(e.target.checked)} /><span className={ui.label}>{p.label}</span></label>{help}</div>
    case 'select':
      return select(p.options?.map(([a, b]) => <option key={a} value={a}>{b}</option>))
    case 'multiselect':
      return many(<Chips opts={p.options ?? []} cur={list} set={set} disabled={disabled} />)
    case 'columns':
      return many(columns.length
        ? <Chips opts={columns.map((c) => [c, c])} cur={list} set={set} disabled={disabled} />
        : <span className={ui.muted}>{list.length ? `選択中: ${list.join('、')}。` : '今は全部の列が対象です。'}一度実行すると、列を選べます</span>)
    case 'anycolumn':
      return select(<>
        <option value="">（指定しない）</option>
        {[...new Set([...known, ...(v ? [String(v)] : [])])].map((c) => <option key={c} value={c}>{c}</option>)}
      </>)
    case 'anycolumns':
      return many(<Chips opts={[...new Set([...known, ...list])].map((c) => [c, c])} cur={list} set={set} disabled={disabled} />)
    case 'number':
    case 'int':
      return one(<NumberInput p={p} v={v} set={set} disabled={disabled} />)
    case 'column':
      return select(<>
        <option value="">（自動: x, y, z 以外の最初の列）</option>
        {[...new Set([...targetCols.filter((c) => !['x', 'y', 'z'].includes(c.toLowerCase())), ...(v ? [String(v)] : [])])].map((c) => <option key={c}>{c}</option>)}
      </>)
    case 'path':
      return one(<><input className={ui.input} list="mlab-datasets" value={String(v ?? '')} disabled={disabled} onChange={(e) => set(e.target.value)} placeholder="例: demo または C:\\CAE\\data" />
        <datalist id="mlab-datasets">{datasets.map((d) => <option key={d.path} value={d.path}>{d.samples} サンプル</option>)}</datalist></>)
    default:
      return one(<input className={ui.input} value={String(v ?? '')} disabled={disabled} onChange={(e) => set(e.target.value)} />)
  }
}

// ── ソースコード ──────────────────────────
export function SourceView({ pkey }: { pkey: string }) {
  const [src, setSrc] = useState<{ file: string; source: string } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { api.source(pkey).then(setSrc).catch((e) => setErr(errMsg(e))) }, [pkey])
  if (err) return <div className={`${ui.note} ${ui.err}`} role="alert">× コードを読めませんでした: {err}</div>
  if (!src) return <p className={ui.muted}>読み込んでいます…</p>
  return (
    <div className={ui.stackS}>
      <p className={ui.muted}>ファイルを直して保存すると、次の操作から自動で反映されます。</p>
      <code style={{ overflowWrap: 'anywhere' }}>{src.file}</code>
      <pre className={s.source} tabIndex={0}>{src.source}</pre>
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
      try { out.push(await api.compare(runId, uid, k, {})) } catch (e) { setErr((x) => [x, `${candidates.find((c) => c.key === k)?.name ?? k}（${errMsg(e)}）`].filter(Boolean).join('、')) }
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
    <div className={ui.stack}>
      <p>この処理と<b>同じ入力</b>に別の手法をかけて、結果を横に並べます。比べる手法は既定の設定で動かします。</p>
      <Chips opts={candidates.filter((c) => c.key !== current.key).map((c) => [c.key, c.name])} cur={picked} set={setPicked} disabled={!!busy} />
      <div className={ui.row}>
        <button className={ui.btn} disabled={!picked.length || !!busy} onClick={run}>{busy ? `計算しています: ${busy}…` : picked.length ? `${picked.length} 件を比べる` : '比べる'}</button>
        {!picked.length && <span className={ui.muted}>比べる手法を 1 つ以上選んでください</span>}
        {groups.length > 0 && cols.length > 1 && (
          <label className={ui.inline}>列
            <select className={ui.input} value={curCol} onChange={(e) => setCol(e.target.value)}>{groups.map((g) => <option key={g}>{g}</option>)}</select>
          </label>
        )}
      </div>
      {err && <div className={`${ui.note} ${ui.err}`} role="alert">× 比べられない手法がありました: {err}</div>}
      {cols.length > 1 && (
        <div className={s.cmpGrid} style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(320px, 1fr))` }}>
          {cols.map((c) => (
            <section key={c.ref} className={s.cmpCol}>
              <h3>{c.name}{c.elapsed !== undefined && <span className={ui.muted}> {c.elapsed.toFixed(2)} 秒</span>}</h3>
              <div className={s.cmpSummary}>{c.summary.slice(0, 4).map(([k, v]) => <div key={k}><span>{k}</span><b>{fmt(v)}</b></div>)}</div>
              {pickItems(c.items).map((it, i) => <Item key={i} it={it} />)}
              {c.views && <button className={`${ui.btn} ${ui.sm}`} onClick={() => setView3d(c.ref)}>3D で見る</button>}
            </section>
          ))}
        </div>
      )}
      {view3d && (() => {
        const r = results.find((x) => x.cid === view3d)
        return r ? <div className={ui.stackS}><h3>{r.name} の 3D</h3><FieldPanel runId={runId} refId={r.cid} viewsIn={viewsIn} viewsOut={r.views_out} prefer={curCol} modifies /></div> : null
      })()}
    </div>
  )
}
