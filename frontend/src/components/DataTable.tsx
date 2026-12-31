/**
 * 「データ」タブ: そのステップの入力（処理前）／出力（処理後）の表を、行 × 列のまま見る。
 * 列名の下に役割（座標・目的変数・特徴量・使わない列）を出す。列名を押すと並べ替え。
 * 1 ページ 100 行。データはサーバ側（runner.table_of）で切り出して送る。
 */
import { useEffect, useState } from 'react'
import { api, errMsg } from '../api'
import type { TablePage, Views } from '../types'
import { fmt } from './Charts'
import ui from '../ui.module.css'
import s from './DataTable.module.css'

const PAGE = 100

interface Props {
  runId: string
  refId: string
  viewsIn: Views | null
  viewsOut: Views | null
  modifies: boolean      // データを変えるステップか（変えないなら処理前／後の切り替えは出さない）
}

export function DataTable({ runId, refId, viewsIn, viewsOut, modifies }: Props) {
  const [which, setWhich] = useState<'in' | 'out'>('out')
  const [sample, setSample] = useState('')
  const [sort, setSort] = useState<{ col: string; desc: boolean } | null>(null)
  const [offset, setOffset] = useState(0)
  const [page, setPage] = useState<TablePage | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const views = which === 'in' ? viewsIn : viewsOut

  useEffect(() => { setOffset(0) }, [which, sample, sort, refId])
  useEffect(() => {
    let alive = true
    api.table(runId, refId, which, { offset, limit: PAGE, sample, sort: sort?.col, desc: sort?.desc })
      .then((p) => { if (alive) { setPage(p); setErr(null) } })
      .catch((e) => { if (alive) { setPage(null); setErr(errMsg(e)) } })
    return () => { alive = false }
  }, [runId, refId, which, offset, sample, sort])

  return (
    <div className={ui.stack}>
      <div className={s.bar}>
        {modifies && viewsIn && (
          <span className={ui.seg}>
            <button aria-pressed={which === 'in'} onClick={() => setWhich('in')}>処理前</button>
            <button aria-pressed={which === 'out'} onClick={() => setWhich('out')}>処理後</button>
          </span>
        )}
        <label>サンプル
          <select className={`${ui.input} ${s.sample}`} value={sample} onChange={(e) => setSample(e.target.value)}>
            <option value="">すべて</option>
            {views?.samples.map((x) => <option key={x}>{x}</option>)}
          </select>
        </label>
      </div>
      {err && <div className={`${ui.note} ${ui.err}`} role="alert">× 表を読めませんでした: {err}</div>}
      {!page && !err && <p className={ui.muted}>読み込んでいます…</p>}
      {page && <>
        <div className={s.bar}>
          <span className={ui.muted}>
            {page.total.toLocaleString()} 行のうち {Math.min(page.total, offset + 1).toLocaleString()}〜{Math.min(page.total, offset + PAGE).toLocaleString()} 行目
            {sort ? `（${sort.col} の${sort.desc ? '大きい' : '小さい'}順）` : '。列名を押すと並べ替え'}
          </span>
          <span className={s.pager}>
            <button className={`${ui.btn} ${ui.sm}`} disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>← 前</button>
            <button className={`${ui.btn} ${ui.sm}`} disabled={offset + PAGE >= page.total} onClick={() => setOffset(offset + PAGE)}>次 →</button>
          </span>
        </div>
        <div className={`${ui.scroll} ${s.scroll}`} tabIndex={0} aria-label="表">
          <table className={ui.table}>
            <thead>
              <tr>{page.columns.map((c, i) => (
                <th key={c.name} className={`${typeof page.rows[0]?.[i] === 'number' ? ui.num : ''} ${c.role === '目的変数' ? s.target : ''}`}
                  aria-sort={sort?.col === c.name ? (sort.desc ? 'descending' : 'ascending') : undefined}>
                  {c.role === '情報' ? c.name : (
                    <button className={ui.sort} onClick={() => setSort((x) => ({ col: c.name, desc: x?.col === c.name ? !x.desc : true }))}>
                      {c.name}{sort?.col === c.name ? (sort.desc ? ' ▼' : ' ▲') : ''}
                    </button>
                  )}
                  <span className={s.role}>{c.role === '情報' ? '' : c.role}</span>
                </th>
              ))}</tr>
            </thead>
            <tbody>{page.rows.map((r, i) => (
              <tr key={offset + i}>{r.map((v, j) => <td key={j} className={typeof v === 'number' ? ui.num : ''}>{fmt(v)}</td>)}</tr>
            ))}</tbody>
          </table>
        </div>
      </>}
    </div>
  )
}
